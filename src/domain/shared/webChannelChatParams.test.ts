import { describe, expect, it } from 'vitest'
import { webChatParamsOf } from './webChannelChatParams'

describe('webChatParamsOf', () => {
  it('只投影网页对话参数', () => {
    expect(webChatParamsOf({
      deepThinking: false,
      smartSearch: true,
      answerMode: '深度思考',
      forceNewWebSession: true,
      ratio: '16:9',
      count: 4,
    } as never)).toEqual({
      deepThinking: false,
      smartSearch: true,
      answerMode: '深度思考',
      forceNewWebSession: true,
    })
  })

  it('未设置的开关不写成 undefined 覆盖网页当前值', () => {
    expect(webChatParamsOf({})).toEqual({})
  })
})
