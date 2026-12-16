import { useEffect } from 'react'
import { useReactFlow } from '@xyflow/react'
import { usePlatform } from '../../../app/providers/PlatformProvider'
import { useCanvasStore } from '../storeContext'
import { shouldSyncStoreViewport } from './flowSurfaceViewport'
import { writeLocalSavedViewport, writeProjectSavedViewport } from './flowViewportPersistence'
import { storeViewportToFlow } from './viewportBridge'
import { consumeViewportTransitionDuration } from '../surface/fitView'

/** Applies external viewport commands without echoing React Flow's gesture frames, and flushes saved viewport on leave/unload. */
export function FlowViewportController() {
  const store = useCanvasStore()
  const flow = useReactFlow()
  const platform = usePlatform()

  useEffect(() => {
    const sync = () => {
      const target = storeViewportToFlow(store.getViewport())
      const duration = consumeViewportTransitionDuration()
      if (!shouldSyncStoreViewport(flow.getViewport(), target)) return
      void flow.setViewport(target, { duration })
    }
    sync()
    const unsubscribe = store.subscribeViewport(sync)
    const projectId = store.getSnapshot().projectId
    const flushLocal = () => { writeLocalSavedViewport(projectId, flow.getViewport()) }
    window.addEventListener('beforeunload', flushLocal)
    return () => {
      window.removeEventListener('beforeunload', flushLocal)
      unsubscribe()
      void writeProjectSavedViewport(platform.storage, projectId, flow.getViewport())
    }
  }, [flow, platform.storage, store])

  return null
}
