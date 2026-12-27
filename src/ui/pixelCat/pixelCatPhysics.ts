export function isPixelCatReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  if (document.documentElement.getAttribute('data-motion') === 'reduced') return true
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

export function clampCatMenuPosition(
  clientX: number,
  clientY: number,
  menuW: number,
  menuH: number,
  margin = 12,
  anchorBiasY = 0,
): { left: number; top: number } {
  if (typeof window === 'undefined') return { left: margin, top: margin }
  const left = Math.max(margin, Math.min(window.innerWidth - menuW - margin, clientX))
  const top = Math.max(
    margin,
    Math.min(window.innerHeight - menuH - margin, clientY - menuH * anchorBiasY),
  )
  return { left, top }
}

/** 首页与画布共享的拎背钟摆阻尼物理步进 */
export function stepGrabPendulum(
  angle: number,
  angVel: number,
  dt: number,
): { angle: number; angVel: number } {
  const nextVel = angVel + (-28 * angle - 5.2 * angVel) * dt
  const nextAngle = Math.max(-42, Math.min(42, angle + nextVel * dt * 24))
  return { angle: nextAngle, angVel: nextVel }
}

/** 首页与画布共享的落底挤压回弹弹簧步进 */
export function stepElasticScale(
  scaleX: number,
  scaleY: number,
  vx: number,
  vy: number,
  dt: number,
): { scaleX: number; scaleY: number; vx: number; vy: number; settled: boolean } {
  if (
    Math.abs(scaleX - 1) <= 0.002 &&
    Math.abs(scaleY - 1) <= 0.002 &&
    Math.abs(vx) <= 0.02 &&
    Math.abs(vy) <= 0.02
  ) {
    return { scaleX: 1, scaleY: 1, vx: 0, vy: 0, settled: true }
  }
  const nextVx = vx + (-180 * (scaleX - 1) - 14 * vx) * dt
  const nextVy = vy + (-180 * (scaleY - 1) - 14 * vy) * dt
  return {
    scaleX: scaleX + nextVx * dt,
    scaleY: scaleY + nextVy * dt,
    vx: nextVx,
    vy: nextVy,
    settled: false,
  }
}
