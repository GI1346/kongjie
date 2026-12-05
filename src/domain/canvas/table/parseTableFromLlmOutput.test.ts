import { expect, it } from 'vitest'
import { parseTableFromLlmOutput } from './parseTableFromLlmOutput'

it('takes fenced JSON over prose and does not treat model values as asset references', () => {
  const source = ['先看表格', '```json', '{"columns":["要求"],"rows":[[{"assetHash":"mock"}],[42]]}', '```'].join(String.fromCharCode(10))
  const table = parseTableFromLlmOutput(source)
  expect(table?.columns.map(({ name }) => name)).toEqual(['要求'])
  expect(table?.rows.map(({ cells }) => cells['field-1'])).toEqual([{ text: '{"assetHash":"mock"}' }, { text: '42' }])
  expect(parseTableFromLlmOutput('结果：[{"场景":"日出"},{"天气":"多云"}]')?.columns.map(({ name }) => name)).toEqual(['场景', '天气'])
  expect(parseTableFromLlmOutput('{"table":{"分镜":"港口"}}')?.rows[0]?.cells['field-1']?.text).toBe('港口')
})

it('falls back to a Markdown table with escaped pipes and rejects unrelated text', () => {
  const table = parseTableFromLlmOutput(['无效 JSON {abc}', '| 镜头 | 氛围 |', '| :--- | ---: |', '| A' + String.fromCharCode(92) + '|B | 蓝色 |', '备注'].join(String.fromCharCode(10)))
  expect(table?.rows.map(({ cells }) => Object.values(cells))).toEqual([[{ text: 'A|B' }, { text: '蓝色' }]])
  expect(parseTableFromLlmOutput('不能拆表')).toBeNull()
})
