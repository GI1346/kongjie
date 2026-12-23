type Rect = { x: number; y: number; w: number; h: number }

/** Shift a whole grid together. Every collision advances past at least one obstacle. */
export function avoidNodes(cells: readonly Rect[], obstacles: readonly Rect[]): Rect[] {
  if (!cells.length) return []
  const gap = 12
  const left = Math.min(...cells.map(c => c.x))
  const right = Math.max(...cells.map(c => c.x + c.w))
  const top = Math.min(...cells.map(c => c.y))
  const bottom = Math.max(...cells.map(c => c.y + c.h))
  let dx = 0
  const row = obstacles.filter(r => r.y < bottom + gap && r.y + r.h + gap > top)
    .sort((a,b) => a.x - b.x)
  for (const r of row) {
    if (r.x >= right + dx + gap) break
    dx = Math.max(dx, r.x + r.w + gap - left)
  }
  return cells.map(c => ({ ...c, x: c.x + dx }))
}
