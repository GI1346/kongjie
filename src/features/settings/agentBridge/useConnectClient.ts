import { useLocation, useNavigate } from 'react-router-dom'
import { usePlatform } from '../../../app/providers/PlatformProvider'
import { createProjectRepository } from '../../../state/project/repository'
import { createProject } from '../../../domain/project/project'
import { projectRoute } from '../../../domain/shared/workbench'
import { closeAgentBridge, getAgentBridgeState } from '../../../state/ui/agentBridgeState'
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
    launch: (client, allowWrite) => {
      const meta = getAgentBridgeState().projectMeta
      // 首页先启动后建项目，使用同一默认名，禁止借用上次的画布数据。
      const target = current
        ? (meta?.projectId === project ? meta : null)
        : { projectId: '', projectName: createProject({ workbench: 'canvas' }, '', 0).name, nodeCount: 0 }
      return launchDesktop(client, allowWrite, false, target)
    },
    ready: (client, created, alreadyOpen, needsFallback) => {
      closeAgentBridge()
      closeGlobalSettings()
      showLaunchNotice(alreadyOpen || needsFallback || client === 'doubao-work'
        ? { client, project: created ?? project, alreadyOpen }
        : null)
    },
    ...(!current && {
      create: async () => (await createProjectRepository(storage).create({ workbench: 'canvas' })).id,
      open: (projectId: string) => navigate(projectRoute('canvas', projectId)),
    }),
  })
  return { current, connect }
}
