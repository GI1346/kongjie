import { useLocation, useNavigate } from 'react-router-dom'
import { usePlatform } from '../../../app/providers/PlatformProvider'
import { createProjectRepository } from '../../../state/project/repository'
import { projectRoute } from '../../../domain/shared/workbench'
import { closeAgentBridge } from '../../../state/ui/agentBridgeState'
import { closeGlobalSettings } from '../../../state/ui/globalSettings'
import { connectClient, launchDesktop } from './connectClient'
import { needsDoubaoSetup, rememberDoubaoCommand } from './doubaoConnector'
import { showLaunchNotice } from './launchNotice'
import type { BridgeClientId } from './bridgeClientCatalog'

export function useConnectClient() {
  const { storage } = usePlatform()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const current = /^\/canvas\/[^/]+\/?$/.test(pathname)
  const project = current ? decodeURIComponent(pathname.split('/')[2]!) : ''
  const launch = (id: BridgeClientId) => connectClient(id, {
    launch: launchDesktop,
    ready: (client, created, alreadyOpen) => {
      closeAgentBridge()
      closeGlobalSettings()
      showLaunchNotice(alreadyOpen ? { client, project: created ?? project } : null)
    },
    ...(!current && {
      create: async () => (await createProjectRepository(storage).create({ workbench: 'canvas' })).id,
      open: (projectId: string) => navigate(projectRoute('canvas', projectId)),
    }),
  })
  const connect = async (id: BridgeClientId, configure = false) => {
    if (id === 'doubao-work' && await needsDoubaoSetup(configure)) return
    await launch(id)
  }
  const confirmDoubao = async (command: string) => {
    await launch('doubao-work')
    rememberDoubaoCommand(command)
  }
  return { current, connect, confirmDoubao }
}
