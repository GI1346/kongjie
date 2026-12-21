interface ActivePointerDrag {
  active: boolean
  release(): void
}

/** 裁剪和视口手势各自实例化。新拖动开始前释放旧监听，结束与卸载均可重复调用。 */
export function createPointerDrag(ports: {
  subscribePointerDrag(handlers: {
    onMove(point: { clientX: number; clientY: number }): void
    onUp(): void
  }): () => void
}) {
  let activeDrag: ActivePointerDrag | null = null

  const releaseActiveDrag = () => {
    const current = activeDrag
    if (!current?.active) return
    current.active = false
    activeDrag = null
    current.release()
  }

  const beginPointerDrag = (
    onMove: (point: { clientX: number; clientY: number }) => void,
  ) => {
    releaseActiveDrag()
    const current: ActivePointerDrag = { active: true, release: () => undefined }
    activeDrag = current
    const end = () => {
      if (!current.active) return
      current.active = false
      if (activeDrag === current) activeDrag = null
      current.release()
    }
    current.release = ports.subscribePointerDrag({ onMove, onUp: end })
    if (!current.active) current.release()
  }

  return { beginPointerDrag, releaseActiveDrag }
}
