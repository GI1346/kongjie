import { withModelIcons } from '../../workbenches/canvas/panels/AgentPanel/agentPanelViewHelpers'
import { channelIconFor, vendorIconFor } from '../../workbenches/canvas/panels/creation/SourceModelMenu'
import type { SourceMenuIcon } from '../../workbenches/canvas/panels/creation/sourceMenuModel'

export type HomeModelLookup = Parameters<typeof withModelIcons>[2]

export function homeModelIcon(item: SourceMenuIcon, modelOf: HomeModelLookup) {
  if (item.kind === 'model') return withModelIcons([item.name], undefined, modelOf)[0]?.icon
  return item.kind === 'vendor' ? vendorIconFor(item.vendor) : channelIconFor(item.protocol)
}
