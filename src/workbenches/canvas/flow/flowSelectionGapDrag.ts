import type { FlowDragAnchor } from './flowSurfaceChangeCoordinator'
import type { FlowSurfaceActionPorts } from './flowSurfaceFlowActionCoordinator'
import { beginFlowNodeDrag, finishFlowNodeDrag } from './flowSurfaceFlowActionCoordinator'
import { FLOATING_SELECTORS } from './flowSurfacePointer'

export function insideSelectionFrame(target: Element | null, surface: HTMLElement, x: number, y: number): boolean {
  if (!target || target.closest(FLOATING_SELECTORS) || target.closest('button,input,textarea,select')) return false
  const frame = surface.querySelector('[data-multi-frame]')?.getBoundingClientRect()
  return !!frame && x >= frame.left && x <= frame.right && y >= frame.top && y <= frame.bottom
}

/** The empty gap has no React Flow node drag event, so finish the same direct-drag transaction ourselves. */
export function beginSelectionGapDrag(anchor: FlowDragAnchor, ports: FlowSurfaceActionPorts, release: (x:number,y:number)=>void, moved: ()=>boolean, surface: HTMLElement, onFinished: ()=>void) {
  const ids = [...anchor.nodes.keys()]
  if (!ids.length) return
  const mainId=ids[0]!
  beginFlowNodeDrag({mainId,draggedIds:ids},ports)
  surface.setAttribute('data-node-dragging','true')
  const blockClick=(event:MouseEvent)=>{event.preventDefault();event.stopImmediatePropagation()}
  surface.addEventListener('click',blockClick,true)
  const clear=()=> { requestAnimationFrame(()=>{surface.removeEventListener('click',blockClick,true);onFinished()}); window.removeEventListener('pointerup',finish,true);window.removeEventListener('pointercancel',cancel,true);window.removeEventListener('blur',cancel);surface.removeAttribute('data-node-dragging') }
  const finish=(event:PointerEvent)=>{
    release(event.clientX,event.clientY);clear()
    if (!moved()) {ports.resetDragTracking();ports.setDragging(false,null);return}
    finishFlowNodeDrag({mainId,draggedIds:ids,moved:true,anchor,pointer:{clientX:event.clientX,clientY:event.clientY},pointerWorld:()=>null},ports)
    ports.setSelectionAsMulti(ids)
  }
  const cancel=()=> {clear();ports.resetDragTracking();ports.setDragging(false,null);ports.setSnapHints(null)}
  window.addEventListener('pointerup',finish,true);window.addEventListener('pointercancel',cancel,true);window.addEventListener('blur',cancel)
}
