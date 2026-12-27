import { useLocation, useNavigate } from 'react-router-dom'
import { usePlatform } from '../../../app/providers/PlatformProvider'
import { createProjectRepository } from '../../../state/project/repository'
import { projectRoute } from '../../../domain/shared/workbench'
import { closeAgentBridge } from '../../../state/ui/agentBridgeState'
import { closeGlobalSettings } from '../../../state/ui/globalSettings'
import { connectClient, launchDesktop } from './connectClient'
import { showLaunchNotice } from './launchNotice'
import type { BridgeClientId } from './bridgeClientCatalog'

export function useConnectClient() {
  const { storage } = usePlatform()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const current = /^\/canvas\/[^/]+\/?$/.test(pathname)
  const project = current ? decodeURIComponent(pathname.split('/')[2]!) : ''
  const connect = (id: BridgeClientId) => connectClient(id, {
    launch: launchDesktop,
    ready: (client, created, alreadyOpen) => {
      closeAgentBridge()
      closeGlobalSettings()
      showLaunchNotice(alreadyOpen || client === 'doubao-work'
        ? { client, project: created ?? project }
        : null)
    },
    ...(!current && {
      create: async () => (await createProjectRepository(storage).create({ workbench: 'canvas' })).id,
      open: (projectId: string) => navigate(projectRoute('canvas', projectId)),
    }),
  })
  return { current, connect }
}
