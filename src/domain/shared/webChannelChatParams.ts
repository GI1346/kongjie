/** 只把当前提示词节点配置的网页对话参数带入运行记录和请求。 */
export function webChatParamsOf(data: {
  deepThinking?: boolean
  smartSearch?: boolean
  answerMode?: string
  forceNewWebSession?: boolean
}) {
  return {
    ...(typeof data.deepThinking === 'boolean' ? { deepThinking: data.deepThinking } : {}),
    ...(typeof data.smartSearch === 'boolean' ? { smartSearch: data.smartSearch } : {}),
    ...(data.answerMode ? { answerMode: data.answerMode } : {}),
    ...(data.forceNewWebSession === true ? { forceNewWebSession: true } : {}),
  }
}
