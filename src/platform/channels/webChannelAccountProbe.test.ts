import { describe, expect, it } from 'vitest'
import { parseWebAccountIdentity, WEB_ACCOUNT_IDENTITY_SCRIPT } from './webChannelAccountProbe'

describe('webChannelAccountProbe', () => {
  it('优先邮箱，其次昵称，坏数据返回 undefined', () => {
    expect(parseWebAccountIdentity(JSON.stringify({ email: 'a@b.com', name: '小明' }))).toBe('a@b.com')
    expect(parseWebAccountIdentity(JSON.stringify({ email: '', name: '小明' }))).toBe('小明')
    expect(parseWebAccountIdentity(JSON.stringify({}))).toBeUndefined()
    expect(parseWebAccountIdentity('not json')).toBeUndefined()
  })

  it('识别脚本是可编译的表达式', () => {
    expect(() => new Function(`return ${WEB_ACCOUNT_IDENTITY_SCRIPT}`)).not.toThrow()
  })
})
