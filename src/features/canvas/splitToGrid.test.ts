import { expect, it } from 'vitest'
import { splitEdges } from './splitToGrid'

it('均分、自定义和单向切分按同一像素边界切图', () => {
  expect(splitEdges(101, 3)).toEqual([0, 34, 67, 101])
  expect(splitEdges(101, 3, [0.2, 0.77])).toEqual([0, 20, 78, 101])
  expect(splitEdges(101, 1, [])).toEqual([0, 101])
  for (const invalid of [[0.4, 0.4], [0.8, 0.1], [0, 0.7], [0.3, 1], [NaN, 0.6], [0.3]]) {
    expect(splitEdges(101, 3, invalid)).toBeNull()
  }
})
