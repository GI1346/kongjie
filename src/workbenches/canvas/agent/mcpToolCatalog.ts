export interface McpToolSchema {
  name: string
  description: string
  access: 'read' | 'write'
  category: 'read' | 'write'
  inputSchema: Record<string, unknown>
}

const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
})

export const MCP_READ_TOOLS: readonly McpToolSchema[] = [
  { name: 'ping_gateway', description: '检测本机 Canvas MCP 网关连通性与权限状态', access: 'read', category: 'read', inputSchema: obj() },
  { name: 'get_project_meta', description: '读取当前画布项目元数据、节点统计与权限模式', access: 'read', category: 'read', inputSchema: obj() },
  { name: 'get_canvas_state', description: '读取当前画布完整快照（节点、连线、分组、选中态与视口）', access: 'read', category: 'read', inputSchema: obj() },
  { name: 'list_nodes', description: '列出画布节点，可按类型或分组过滤', access: 'read', category: 'read', inputSchema: obj({ type: { type: 'string' }, groupId: { type: 'string' } }) },
  { name: 'get_node_detail', description: '读取单个节点的完整参数、上下游连线与运行状态', access: 'read', category: 'read', inputSchema: obj({ nodeId: { type: 'string' } }, ['nodeId']) },
  { name: 'list_groups', description: '列出画布内所有分组及其成员节点清单', access: 'read', category: 'read', inputSchema: obj() },
  { name: 'get_edges', description: '列出画布中全部或指定节点的连线', access: 'read', category: 'read', inputSchema: obj({ nodeId: { type: 'string' } }) },
  { name: 'search_nodes', description: '按关键词搜索节点标题、提示词正文或模型名', access: 'read', category: 'read', inputSchema: obj({ query: { type: 'string' } }, ['query']) },
  { name: 'get_run_status', description: '读取当前画布各节点的排队/运行/成功/失败实时状态', access: 'read', category: 'read', inputSchema: obj({ nodeIds: { type: 'array', items: { type: 'string' } } }) },
  { name: 'read_asset_image', description: '读取指定节点或素材哈希的图片内容（Base64 Data URL），供看图质检', access: 'read', category: 'read', inputSchema: obj({ nodeId: { type: 'string' }, assetHash: { type: 'string' } }) },
  { name: 'list_history', description: '读取节点最近生成版本历史与运行记录', access: 'read', category: 'read', inputSchema: obj({ nodeId: { type: 'string' }, limit: { type: 'number' } }) },
  { name: 'list_models', description: '列出所有已启用渠道与全模态模型及参数能力（脱敏不含 API Key）', access: 'read', category: 'read', inputSchema: obj({ mode: { type: 'string', enum: ['image', 'video', 'text', 'audio'] } }) },
  { name: 'list_presets', description: '列出空界画布全部内置预设（分镜叙事/空间与机位/设定图/质感调节）', access: 'read', category: 'read', inputSchema: obj({ category: { type: 'string' } }) },
  { name: 'list_skills', description: '按关键词、来源或分类检索空界技能库（内置/LibTV/即梦/我的技能）', access: 'read', category: 'read', inputSchema: obj({ query: { type: 'string' }, source: { type: 'string' }, category: { type: 'string' }, limit: { type: 'number' } }) },
  { name: 'get_skill_detail', description: '读取指定技能的完整指令正文与输入模式规范', access: 'read', category: 'read', inputSchema: obj({ skillId: { type: 'string' } }, ['skillId']) },
  { name: 'list_inspirations', description: '按关键词、分类或标签检索空界灵感库（返回条目 id、标题、正文提示词与标签）', access: 'read', category: 'read', inputSchema: obj({ query: { type: 'string' }, category: { type: 'string' }, tag: { type: 'string' }, sourceId: { type: 'string' }, limit: { type: 'number' } }) },
]

export const MCP_WRITE_TOOLS: readonly McpToolSchema[] = [
  { name: 'create_node', description: '创建单个画布节点（支持完整 1-to-1 画布 UI 参数直传与缺省回退）', access: 'write', category: 'write', inputSchema: obj({ type: { type: 'string' }, title: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, prompt: { type: 'string' }, text: { type: 'string' }, draft: { type: 'string' }, mode: { type: 'string' }, channelId: { type: 'string' }, channelName: { type: 'string' }, model: { type: 'string' }, quality: { type: 'string' }, aspectRatio: { type: 'string' }, customSize: { type: 'string' }, background: { type: 'string' }, count: { type: 'number' }, presetId: { type: 'string' }, skillId: { type: 'string' }, llmOutputMode: { type: 'string' }, contextAssets: { type: 'array' } }, ['type']) },
  { name: 'batch_create_nodes', description: '批量创建节点并自动防重叠排版（支持完整模型/预设/技能/自定义尺寸/张数 1-20）', access: 'write', category: 'write', inputSchema: obj({ nodes: { type: 'array', items: { type: 'object' } }, groupTitle: { type: 'string' }, gapX: { type: 'number' }, gapY: { type: 'number' } }, ['nodes']) },
  { name: 'update_node', description: '更新节点标题、坐标、尺寸或禁用状态', access: 'write', category: 'write', inputSchema: obj({ nodeId: { type: 'string' }, title: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, disabled: { type: 'boolean' } }, ['nodeId']) },
  { name: 'update_node_prompt', description: '更新提示词节点正文/草稿/技能/拆表模式，可选触发优化/翻译/反推', access: 'write', category: 'write', inputSchema: obj({ nodeId: { type: 'string' }, text: { type: 'string' }, draft: { type: 'string' }, skillId: { type: 'string' }, llmOutputMode: { type: 'string' }, action: { type: 'string', enum: ['optimize', 'translate', 'describe'] } }, ['nodeId']) },
  { name: 'update_node_params', description: '更新生成节点全量参数（渠道/模型/画质/比例/自定义像素/透明底/张数 1-20/预设/参考图角色）', access: 'write', category: 'write', inputSchema: obj({ nodeId: { type: 'string' }, channelId: { type: 'string' }, channelName: { type: 'string' }, model: { type: 'string' }, mode: { type: 'string' }, quality: { type: 'string' }, aspectRatio: { type: 'string' }, customSize: { type: 'string' }, background: { type: 'string' }, count: { type: 'number' }, presetId: { type: 'string' }, contextAssets: { type: 'array' }, prompt: { type: 'string' } }, ['nodeId']) },
  { name: 'import_local_asset', description: '将本机图片/视频/音频或 Data URL 导入为画布素材节点', access: 'write', category: 'write', inputSchema: obj({ name: { type: 'string' }, mime: { type: 'string' }, base64: { type: 'string' }, title: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' } }, ['base64']) },
  { name: 'delete_nodes', description: '删除指定节点（进撤销栈，支持 Ctrl+Z 恢复）', access: 'write', category: 'write', inputSchema: obj({ nodeIds: { type: 'array', items: { type: 'string' } } }, ['nodeIds']) },
  { name: 'connect_nodes', description: '在两个画布节点之间建立连线', access: 'write', category: 'write', inputSchema: obj({ sourceId: { type: 'string' }, targetId: { type: 'string' }, sourcePort: { type: 'string' }, targetPort: { type: 'string' } }, ['sourceId', 'targetId']) },
  { name: 'disconnect_nodes', description: '断开指定连线或两节点间连线', access: 'write', category: 'write', inputSchema: obj({ edgeId: { type: 'string' }, sourceId: { type: 'string' }, targetId: { type: 'string' } }) },
  { name: 'group_nodes', description: '将多个节点打组（自动预留顶部 36px 拖动栏与双向自适应包络）', access: 'write', category: 'write', inputSchema: obj({ nodeIds: { type: 'array', items: { type: 'string' } }, title: { type: 'string' } }, ['nodeIds']) },
  { name: 'ungroup_nodes', description: '解散指定分组并保留所有成员节点原位', access: 'write', category: 'write', inputSchema: obj({ groupId: { type: 'string' } }, ['groupId']) },
  { name: 'auto_layout', description: '按宫格/水平/垂直模式自动排列指定或选中节点', access: 'write', category: 'write', inputSchema: obj({ nodeIds: { type: 'array', items: { type: 'string' } }, mode: { type: 'string', enum: ['grid', 'row', 'column'] } }) },
  { name: 'run_node', description: '运行单个生成节点或可执行提示词节点', access: 'write', category: 'write', inputSchema: obj({ nodeId: { type: 'string' }, inPlace: { type: 'boolean' } }, ['nodeId']) },
  { name: 'run_group', description: '整组原地并发运行组内所有可执行生成与提示词节点', access: 'write', category: 'write', inputSchema: obj({ groupId: { type: 'string' }, memberIds: { type: 'array', items: { type: 'string' } } }) },
  { name: 'stop_run', description: '停止指定节点、分组或全部正在运行的任务', access: 'write', category: 'write', inputSchema: obj({ nodeId: { type: 'string' }, groupId: { type: 'string' } }) },
]

export const MCP_ALL_TOOLS: readonly McpToolSchema[] = [...MCP_READ_TOOLS, ...MCP_WRITE_TOOLS]
export const MCP_READ_TOOL_NAMES = new Set<string>(MCP_READ_TOOLS.map((t) => t.name))
export const MCP_WRITE_TOOL_NAMES = new Set<string>(MCP_WRITE_TOOLS.map((t) => t.name))

export function mcpCapabilitiesPayload(allowWrite: boolean): {
  protocolVersion: number
  canvasOpen: boolean
  allowWriteAndGenerate: boolean
  tools: McpToolSchema[]
  denied: string[]
} {
  return {
    protocolVersion: 1,
    canvasOpen: true,
    allowWriteAndGenerate: allowWrite,
    tools: [...MCP_ALL_TOOLS],
    denied: allowWrite ? [] : MCP_WRITE_TOOLS.map((t) => t.name),
  }
}
