/** 普通裁剪和默认参数保留自由档。 */
export const RATIO_CHOICES: readonly { label: string; value: string }[] = [
  { label: '自由', value: '' },
  { label: '1:1', value: '1:1' },
  { label: '4:3', value: '4:3' },
  { label: '3:4', value: '3:4' },
  { label: '16:9', value: '16:9' },
  { label: '9:16', value: '9:16' },
  { label: '3:2', value: '3:2' },
  { label: '2:3', value: '2:3' },
  { label: '21:9', value: '21:9' },
]

/** 提取选区按模型面板顺序展示固定比例。 */
export const EXTRACT_RATIO_CHOICES = [
  '1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '2:1', '1:2', '21:9', '9:21',
].map(value => ({ label: value, value }))
