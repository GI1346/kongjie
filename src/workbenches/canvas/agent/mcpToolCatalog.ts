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

export const MCP_WORKSPACE_INSTRUCTIONS = [
  '【空界全功能操作指南（Kongjie Canvas MCP）】',
  '1. 项目管理：支持 list_projects / create_project / open_project / rename_project（创建或切换项目后自动打开目标画布，后续画布工具直接作用于当前打开项目）。',
  '2. 多工作区：支持画布（canvas）、项目列表（projects）、电商工作台（ecommerce）、漫剧工作台（comic/storyboard）、技能库（skills）、灵感库（inspirations）、生成历史（history），可通过 navigate_view 切换。',
  '3. 资产与默认参数：支持检索「我的素材」与套件（list_my_assets）、将素材或生成历史摆放到画布（place_asset_on_canvas）、读写画布左上角「默认值」面板（get_canvas_defaults / set_canvas_defaults）、检索灵感库（list_inspirations / get_inspiration_detail）与技能库（list_skills / get_skill_detail）。',
  '4. 画布全能力：支持 generation / prompt / group / fusion / table / compare / concurrent 节点；支持 1–20 张数、内置预设、780+ 技能库 Skill、16 倍数自定义像素（customSize）与任意比例、整组原地并发执行（run_group）、视口居中聚焦（focus_node）与全事务 Ctrl+Z 撤销重做（undo / redo）。',
  '5. 推荐调用顺序：首次接入先调 get_workspace_overview，按需查询 list_projects / list_models / list_presets / list_skills / list_inspirations / list_my_assets / get_canvas_defaults，再执行新建/打开项目、摆放素材、批量编排节点、打组与整组并发运行。',
].join('\n')

export const MCP_READ_TOOLS: readonly McpToolSchema[] = [
  { name: 'ping_gateway', description: '检测本机 Canvas MCP 网关连通性与权限状态', access: 'read', category: 'read', inputSchema: obj() },
  { name: 'get_workspace_overview', description: '读取空界全功能操作指南、全部工作区边界、画布能力摘要与推荐调用顺序', access: 'read', category: 'read', inputSchema: obj() },
  { name: 'list_projects', description: '列出空界全部项目（id、名称、工作区类型、更新时间、节点数与是否当前激活）', access: 'read', category: 'read', inputSchema: obj({ workbench: { type: 'string', enum: ['canvas', 'ecommerce', 'storyboard'] }, query: { type: 'string' }, limit: { type: 'number' } }) },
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
  { name: 'list_my_assets', description: '列出画布左上角「我的素材」库中的用户素材、套件与可选历史资产（id、名称、类型、尺寸）', access: 'read', category: 'read', inputSchema: obj({ query: { type: 'string' }, kind: { type: 'string', enum: ['all', 'image', 'video', 'kit'] }, source: { type: 'string', enum: ['all', 'library', 'kits', 'history'] }, limit: { type: 'number' } }) },
  { name: 'get_canvas_defaults', description: '读取画布左上角「默认值」面板当前生效的默认渠道、模型、画质、比例、张数与记忆开关（脱敏）', access: 'read', category: 'read', inputSchema: obj({ category: { type: 'string', enum: ['image', 'video', 'chat'] } }) },
  { name: 'list_models', description: '列出所有已启用渠道与全模态模型及参数能力（脱敏不含 API Key）', access: 'read', category: 'read', inputSchema: obj({ mode: { type: 'string', enum: ['image', 'video', 'text', 'audio'] } }) },
  { name: 'list_presets', description: '列出空界画布全部内置预设（分镜叙事/空间与机位/设定图/质感调节）', access: 'read', category: 'read', inputSchema: obj({ category: { type: 'string' } }) },
  { name: 'list_skills', description: '按关键词、来源或分类检索空界技能库（内置/LibTV/即梦/我的技能）', access: 'read', category: 'read', inputSchema: obj({ query: { type: 'string' }, source: { type: 'string' }, category: { type: 'string' }, limit: { type: 'number' } }) },
  { name: 'get_skill_detail', description: '读取指定技能的完整指令正文与输入模式规范', access: 'read', category: 'read', inputSchema: obj({ skillId: { type: 'string' } }, ['skillId']) },
  { name: 'list_inspirations', description: '按关键词、分类或标签检索空界灵感库（返回条目 id、标题、正文提示词与标签）', access: 'read', category: 'read', inputSchema: obj({ query: { type: 'string' }, category: { type: 'string' }, tag: { type: 'string' }, sourceId: { type: 'string' }, limit: { type: 'number' } }) },
  { name: 'get_inspiration_detail', description: '按 id 读取灵感库单条案例的完整提示词、标签、分类与出处信息', access: 'read', category: 'read', inputSchema: obj({ id: { type: 'string' } }, ['id']) },
]

export const MCP_WRITE_TOOLS: readonly McpToolSchema[] = [
  { name: 'create_project', description: '新建空界项目（默认画布，可选电商/漫剧）并自动打开进入', access: 'write', category: 'write', inputSchema: obj({ name: { type: 'string' }, workbench: { type: 'string', enum: ['canvas', 'ecommerce', 'storyboard', 'comic'] } }) },
  { name: 'open_project', description: '切换到指定 projectId 或按项目名称匹配的已有项目', access: 'write', category: 'write', inputSchema: obj({ projectId: { type: 'string' }, name: { type: 'string' } }) },
  { name: 'rename_project', description: '重命名指定项目', access: 'write', category: 'write', inputSchema: obj({ projectId: { type: 'string' }, name: { type: 'string' } }, ['projectId', 'name']) },
  { name: 'place_asset_on_canvas', description: '将「我的素材」或「生成历史」中的指定资产放到当前画布作为节点（支持坐标或自动排版）', access: 'write', category: 'write', inputSchema: obj({ assetId: { type: 'string' }, assetHash: { type: 'string' }, title: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' } }) },
  { name: 'set_canvas_defaults', description: '更新画布左上角「默认值」面板配置（类别、渠道、模型、比例、画质、张数与记住上次参数开关）', access: 'write', category: 'write', inputSchema: obj({ category: { type: 'string', enum: ['image', 'video', 'chat'] }, channelId: { type: 'string' }, channelName: { type: 'string' }, model: { type: 'string' }, ratio: { type: 'string' }, quality: { type: 'string' }, resolution: { type: 'string' }, count: { type: 'number' }, recipeMemory: { type: 'boolean' } }) },
  { name: 'navigate_view', description: '在空界工作区之间切换（canvas/projects/ecommerce/comic/skills/inspirations/history）', access: 'write', category: 'write', inputSchema: obj({ view: { type: 'string', enum: ['canvas', 'projects', 'ecommerce', 'comic', 'storyboard', 'skills', 'inspirations', 'history'] }, projectId: { type: 'string' } }, ['view']) },
  { name: 'focus_node', description: '将画布视口平滑居中并选中高亮指定 nodeId 或 groupId', access: 'write', category: 'write', inputSchema: obj({ nodeId: { type: 'string' }, groupId: { type: 'string' } }) },
  { name: 'undo', description: '触发当前画布的撤销（Ctrl+Z），可指定步数', access: 'write', category: 'write', inputSchema: obj({ steps: { type: 'number' } }) },
  { name: 'redo', description: '触发当前画布的重做（Ctrl+Y / Ctrl+Shift+Z），可指定步数', access: 'write', category: 'write', inputSchema: obj({ steps: { type: 'number' } }) },
  { name: 'create_node', description: '创建单个画布节点（支持完整 1-to-1 画布 UI 参数直传与缺省回退）', access: 'write', category: 'write', inputSchema: obj({ type: { type: 'string' }, title: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, prompt: { type: 'string' }, text: { type: 'string' }, draft: { type: 'string' }, mode: { type: 'string' }, channelId: { type: 'string' }, channelName: { type: 'string' }, model: { type: 'string' }, quality: { type: 'string' }, aspectRatio: { type: 'string' }, customSize: { type: 'string' }, background: { type: 'string' }, outputMode: { type: 'string', enum: ['standard', 'raster_layer', 'svg_layer'] }, count: { type: 'number' }, presetId: { type: 'string' }, skillId: { type: 'string' }, llmOutputMode: { type: 'string' }, contextAssets: { type: 'array' } }, ['type']) },
  { name: 'batch_create_nodes', description: '批量创建节点并自动防重叠排版（支持完整模型/预设/技能/自定义尺寸/张数 1-20）', access: 'write', category: 'write', inputSchema: obj({ nodes: { type: 'array', items: { type: 'object' } }, groupTitle: { type: 'string' }, gapX: { type: 'number' }, gapY: { type: 'number' } }, ['nodes']) },
  { name: 'update_node', description: '更新节点标题、坐标、尺寸或禁用状态', access: 'write', category: 'write', inputSchema: obj({ nodeId: { type: 'string' }, title: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, disabled: { type: 'boolean' } }, ['nodeId']) },
  { name: 'update_node_prompt', description: '更新提示词节点正文/草稿/技能/拆表模式，可选触发优化/翻译/反推', access: 'write', category: 'write', inputSchema: obj({ nodeId: { type: 'string' }, text: { type: 'string' }, draft: { type: 'string' }, skillId: { type: 'string' }, llmOutputMode: { type: 'string' }, action: { type: 'string', enum: ['optimize', 'translate', 'describe'] } }, ['nodeId']) },
  { name: 'update_node_params', description: '更新生成节点全量参数（渠道/模型/画质/比例/自定义像素/透明底/输出模式/张数 1-20/预设/参考图角色）', access: 'write', category: 'write', inputSchema: obj({ nodeId: { type: 'string' }, channelId: { type: 'string' }, channelName: { type: 'string' }, model: { type: 'string' }, mode: { type: 'string' }, quality: { type: 'string' }, aspectRatio: { type: 'string' }, customSize: { type: 'string' }, background: { type: 'string' }, outputMode: { type: 'string', enum: ['standard', 'raster_layer', 'svg_layer'] }, count: { type: 'number' }, presetId: { type: 'string' }, contextAssets: { type: 'array' }, prompt: { type: 'string' } }, ['nodeId']) },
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

export const MCP_WORKSPACE_READ_TOOLS = new Set<string>([
  'get_workspace_overview',
  'list_projects',
  'get_inspiration_detail',
  'list_my_assets',
  'get_canvas_defaults',
])

export const MCP_WORKSPACE_WRITE_TOOLS = new Set<string>([
  'create_project',
  'open_project',
  'rename_project',
  'place_asset_on_canvas',
  'set_canvas_defaults',
  'navigate_view',
  'focus_node',
  'undo',
  'redo',
])

export const MCP_ALL_TOOLS: readonly McpToolSchema[] = [...MCP_READ_TOOLS, ...MCP_WRITE_TOOLS]
export const MCP_READ_TOOL_NAMES = new Set<string>(MCP_READ_TOOLS.map((t) => t.name))
export const MCP_WRITE_TOOL_NAMES = new Set<string>(MCP_WRITE_TOOLS.map((t) => t.name))

export function mcpCapabilitiesPayload(
  allowWrite: boolean,
  canvasOpen = true,
): {
  protocolVersion: number
  canvasOpen: boolean
  allowWriteAndGenerate: boolean
  instructions: string
  tools: McpToolSchema[]
  denied: string[]
} {
  return {
    protocolVersion: 1,
    canvasOpen,
    allowWriteAndGenerate: allowWrite,
    instructions: MCP_WORKSPACE_INSTRUCTIONS,
    tools: [...MCP_ALL_TOOLS],
    denied: allowWrite ? [] : MCP_WRITE_TOOLS.map((t) => t.name),
  }
}
