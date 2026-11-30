/** 豆包生图提示词自动拼接数量要求（若提示词未显式声明 N 张）。 */
export function formatDoubaoImagePrompt(prompt: string, count?: number): string {
  const trimmed = prompt.trim()
  if (!trimmed) return ''
  if (!count || !Number.isInteger(count) || count <= 1 || count > 4) return trimmed
  const requested = ['一', '二两', '三', '四'][count - 1]
  const sameCount = new RegExp('(?:生成|画|输出)\\s*(?:' + count + '|[' + requested + '])\\s*张')
  return sameCount.test(trimmed) ? trimmed : trimmed + '，生成' + count + '张图片'
}
