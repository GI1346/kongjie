import wordmarkUrl from '../../../../assets/agent-welcome-wordmark.svg'

/** 「今天想画点什么」手写体艺术字矢量标（取自用户提供的 一句话-01 手绘稿，#1233）。 */
export function AgentWelcomeWordmark({ className }: { className?: string }) {
  return (
    <img
      src={wordmarkUrl}
      className={className}
      data-agent-welcome-wordmark
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  )
}
