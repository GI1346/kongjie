import { it, expect } from 'vitest'
import { finishOrRecoverNoToolsTurn } from './agentRunConfirmationGuard'

it('retries empty answers at most twice without adding tool calls', () => {
  const input = { allowedToolNames: new Set<string>(), text: '', messages: [], finishReason: 'length' }
  expect(finishOrRecoverNoToolsTurn({ ...input, retries: 0 })).toMatchObject({ kind: 'retry', retries: 1 })
  expect(finishOrRecoverNoToolsTurn({ ...input, retries: 1 })).toMatchObject({ kind: 'retry', retries: 2 })
  expect(finishOrRecoverNoToolsTurn({ ...input, retries: 2 })).toMatchObject({ kind: 'error' })
  expect(input.messages).toHaveLength(2)
  expect(finishOrRecoverNoToolsTurn({ ...input, retries: 0, text: '已收到' })).toBeNull()
})
