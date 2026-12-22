export class ProjectQueryTimeoutError extends Error {
  readonly label: string
  readonly timeoutMs: number

  constructor(label: string, timeoutMs: number) {
    super(`[project] 查询超时（${timeoutMs}ms）：${label}`)
    this.name = 'ProjectQueryTimeoutError'
    this.label = label
    this.timeoutMs = timeoutMs
  }
}

export function withQueryTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new ProjectQueryTimeoutError(label, timeoutMs))
    }, timeoutMs)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}
