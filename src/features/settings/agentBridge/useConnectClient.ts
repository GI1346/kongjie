import { useLocation, useNavigate } from 'react-router-dom'
import { usePlatform } from '../../../app/providers/PlatformProvider'
import { createProjectRepository } from '../../../state/project/repository'
import { projectRoute } from '../../../domain/shared/workbench'
import { closeAgentBridge, shouldPrefill } from '../../../state/ui/agentBridgeState'
import { closeGlobalSettings } from '../../../state/ui/globalSettings'
import { connectClient, launchDesktop } from './connectClient'
import { showLaunchNotice } from './launchNotice'
import { cursorDraft } from './messageDraft'
import type { BridgeClientId } from './bridgeClientCatalog'
export function useConnectClient() {
  const { storage } = usePlatform()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const project = decodeURIComponent(/^\/canvas\/([^/]+)\/?$/.exec(pathname)?.[1] ?? '')
  const connect = (id: BridgeClientId) => {
    const prefill = shouldPrefill(id)
    let verifyOnly = false
    return connectClient(id, {
      launch: async client => {
        const prompt = prefill && client === 'cursor' ? cursorDraft(project) : undefined
        const result = await launchDesktop(client, false, prompt)
        verifyOnly = result.method === 'draft'
        return result
      },
      ready: (client, created, alreadyOpen) => {
        closeAgentBridge()
        closeGlobalSettings()
        showLaunchNotice(prefill || alreadyOpen
          ? { client, project: created ?? project, running: alreadyOpen, verifyOnly, status: prefill ? 'pending' : 'manual' }
          : null)
      },
      ...(!project && {
        create: async () => (await createProjectRepository(storage).create({ workbench: 'canvas' })).id,
        open: (projectId: string) => navigate(projectRoute('canvas', projectId)),
      }),
    })
  }
  return { current: !!project, connect }
}
