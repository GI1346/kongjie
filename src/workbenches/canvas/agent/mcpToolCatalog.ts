import { AGENT_NODE_TYPES } from '../../../domain/agent/plan'

export interface McpToolSchema {
  name: string
  description: string
  access: 'read' | 'write'
  category: 'read' | 'write'
  inputSchema: Record<string, unknown>
}

const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({
  type: 'object', properties, ...(required.length ? { required } : {}),
})
const [s, n, b, sa] = [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }, { type: 'array', items: { type: 'string' } }] as const

export const NO_CANVAS_OPEN_ERROR = '当前未打开画布页面，请先在空界中进入目标画布'

export const MCP_WORKSPACE_INSTRUCTIONS =
  '仅读写当前已打开画布（不跨项目/不切页）。先调 pingGateway / readGraph 看结构，按需查 listModels / listPresets / listSkills。' +
  '1) 未指定模型/渠道/质量时省略 channelId/channelName/model/quality（自动沿用画布最近记忆与质量，勿自行挑模型）。' +
  '2) 画布已有对应提示词或参考图节点时，即使只说“生成/出图”未提连线，也默认用 attach + edges 连到新建 generation 节点再 runNode（一提示词连一生成，勿孤立新建；已连上游提示词时下游 data.prompt 留空 ""，勿重复抄写）。' +
  '3) 改已出图画面须新建生成节点并 attach+连线旧图，勿覆盖已出图正文。' +
  '4) runNode / runFrom / runGroup 异步返 started 勿重发；等出图直接调 getRunStatus（默认本机静默等 45 秒），无需 sleep；查成图看 readGraph 的 hasOutput / filePath，按需 readImage 抽检。'

const APPLY_PLAN_SCHEMA = obj(
  {
    summary: { type: 'string', description: '一句话说明本次编排计划' },
    nodes: {
      type: 'array',
      description: '要新建的节点（attach 复用的已有节点也须放入同 localId 以便连线）',
      items: obj(
        {
          localId: { type: 'string', description: '计划内唯一临时 id，供 edges 与 attach 引用' },
          type: { type: 'string', enum: [...AGENT_NODE_TYPES], description: '节点类型（常用 prompt / generation）' },
          title: { type: 'string', description: '节点短标题' },
          order: { type: 'integer', description: '步骤序号，从 0 起（系统自动排版）' },
          data: {
            type: 'object',
            description: '提示词节点写 text；生成节点写 prompt/mode/ratio/resolution/quality/count/background/outputMode/customSize；已连线上游提示词节点时 prompt 留空 ""，勿重复抄写上游正文；未指定模型/渠道/质量时省略即可自动沿用画布记忆',
          },
        },
        ['localId', 'type', 'data'],
      ),
    },
    edges: {
      type: 'array',
      description: '连线列表，source/target 均填计划内 localId',
      items: obj({ source: { type: 'string', description: '起点 localId' }, target: { type: 'string', description: '终点 localId' }, sourcePort: s, targetPort: s }, ['source', 'target']),
    },
    attach: {
      type: 'array',
      description: '复用画布已有节点作上游（挂载节点仍须放入 nodes 并配 edges 连线）',
      items: obj({ localId: { type: 'string', description: '计划内临时 localId' }, existingNodeId: { type: 'string', description: '画布已有节点真实 id（如 node_xxx）' } }, ['localId', 'existingNodeId']),
    },
    groupTitle: s,
  },
  ['nodes'],
)

/** 只读工具（8 个 · 始终开放） */
export const MCP_READ_TOOLS: readonly McpToolSchema[] = [
  { name: 'pingGateway', description: '探活并返回当前是否已打开画布及项目名', access: 'read', category: 'read', inputSchema: obj() },
  { name: 'readGraph', description: '读取当前画布精简结构（默认compact=true,limit=100，含filePath/offset分页与all/selection/group筛选，返回totalNodes/hasMore/nextOffset）', access: 'read', category: 'read', inputSchema: obj({ compact: b, limit: n, offset: n, type: s, groupId: s, query: s, scope: { type: 'string', enum: ['all', 'selection', 'group'] } }) },
  { name: 'readNodeDetail', description: '按nodeId读取单节点完整提示词、参数、真实像素、文件路径与报错', access: 'read', category: 'read', inputSchema: obj({ nodeId: s }, ['nodeId']) },
  { name: 'readImage', description: '读取单节点成图抽检（默认缩放<=640px JPEG，元数据保留原图尺寸；fullRes=true返原图）', access: 'read', category: 'read', inputSchema: obj({ nodeId: s, assetHash: s, fullRes: b }) },
  { name: 'getRunStatus', description: '查询指定节点、分组或当前画布的实时运行状态（支持waitSec=0..55本机静默长轮询，默认45秒，完成即返回；传0立即查）', access: 'read', category: 'read', inputSchema: obj({ nodeId: s, nodeIds: sa, groupId: s, waitSec: { type: 'integer', minimum: 0, maximum: 55, default: 45 } }) },
  { name: 'listModels', description: '列出已启用渠道与全模态模型及能力（含8K/分层/Seedream 5.5，脱敏不含Key）', access: 'read', category: 'read', inputSchema: obj({ mode: { type: 'string', enum: ['image', 'video', 'text', 'audio'] } }) },
  { name: 'listPresets', description: '列出画布内置预设清单', access: 'read', category: 'read', inputSchema: obj({ category: s }) },
  { name: 'listSkills', description: '分页检索技能库（默认limit=10返摘要；传skillId返完整详情）', access: 'read', category: 'read', inputSchema: obj({ skillId: s, query: s, source: s, category: s, limit: n, offset: n }) },
]

/** 画布编排（13） + 运行控制（4） = 17 个操控工具（受 mcpAllowWriteAndGenerate 门控） */
export const MCP_WRITE_TOOLS: readonly McpToolSchema[] = [
  { name: 'applyPlan', description: '批量建节点并连线（复用已有提示词/素材图用 attach+edges；连上游提示词时下游 prompt 留空 ""；未指定模型/渠道/质量请省略以沿用画布记忆）', access: 'write', category: 'write', inputSchema: APPLY_PLAN_SCHEMA },
  { name: 'updateNode', description: '单个或批量修改节点提示词与生成参数（已出图节点禁止覆盖正文，改图请新建生成节点并 attach+连线旧图）', access: 'write', category: 'write', inputSchema: obj({ nodeId: s, nodeIds: sa, data: { type: 'object' }, prompt: s, text: s, draft: s, channelId: s, channelName: s, model: s, mode: s, quality: s, resolution: s, ratio: s, aspectRatio: s, customSize: s, background: s, outputMode: { type: 'string', enum: ['standard', 'raster_layer', 'svg_layer'] }, count: n, presetId: s, skillId: s }) },
  { name: 'renameNode', description: '修改节点标题', access: 'write', category: 'write', inputSchema: obj({ nodeId: s, title: s }, ['nodeId', 'title']) },
  { name: 'moveNodes', description: '移动节点（positions精确坐标或dx/dy位移）', access: 'write', category: 'write', inputSchema: obj({ nodeIds: sa, positions: { type: 'array', items: { type: 'object' } }, dx: n, dy: n }, ['nodeIds']) },
  { name: 'resizeNodes', description: '统一宽高或等比缩放节点（保持原比例）', access: 'write', category: 'write', inputSchema: obj({ nodeIds: sa, width: n, height: n, scale: n, useMax: b }, ['nodeIds']) },
  { name: 'arrangeNodes', description: '按horizontal/vertical/grid自动排版节点', access: 'write', category: 'write', inputSchema: obj({ nodeIds: sa, layout: { type: 'string', enum: ['horizontal', 'vertical', 'grid'] }, gap: n, columns: n }) },
  { name: 'connectNodes', description: '给已有节点建立连线', access: 'write', category: 'write', inputSchema: obj({ sourceId: s, targetId: s, sourcePort: s, targetPort: s }, ['sourceId', 'targetId']) },
  { name: 'deleteItems', description: '删除指定节点与/或连线（同时支持nodeIds与edgeIds，支持Ctrl+Z）', access: 'write', category: 'write', inputSchema: obj({ nodeIds: sa, edgeIds: sa, pairs: { type: 'array', items: { type: 'object' } } }) },
  { name: 'importLocalAsset', description: '将本机图片/视频/音频导入当前画布成为节点（支持filePath或base64，支持Ctrl+Z）', access: 'write', category: 'write', inputSchema: obj({ filePath: s, base64: s, mime: s, title: s, name: s, x: n, y: n }) },
  { name: 'manageGroups', description: '分组管理：action=group打组 / ungroup解组（支持Ctrl+Z）', access: 'write', category: 'write', inputSchema: obj({ action: { type: 'string', enum: ['group', 'ungroup'] }, nodeIds: sa, groupId: s, title: s }, ['action']) },
  { name: 'compareNodes', description: '将两张图片节点建为A/B对比节点', access: 'write', category: 'write', inputSchema: obj({ leftNodeId: s, rightNodeId: s }, ['leftNodeId', 'rightNodeId']) },
  { name: 'sliceImage', description: '对图片节点执行选区提取(extract)或像素裁剪(crop)', access: 'write', category: 'write', inputSchema: obj({ nodeId: s, mode: { type: 'string', enum: ['extract', 'crop'] }, rect: obj({ x: n, y: n, w: n, h: n }, ['x', 'y', 'w', 'h']), ratio: s }, ['nodeId', 'mode', 'rect']) },
  { name: 'splitGrid', description: '将图片节点按rows×cols宫格切图铺开', access: 'write', category: 'write', inputSchema: obj({ nodeId: s, rows: n, cols: n }, ['nodeId', 'rows', 'cols']) },
  { name: 'runNode', description: '异步运行单个或指定节点（立即返回started，运行中返回already_running）', access: 'write', category: 'write', inputSchema: obj({ nodeId: s, nodeIds: sa, inPlace: b }) },
  { name: 'runFrom', description: '异步沿连线运行下游可执行节点链（立即返回started，防重入）', access: 'write', category: 'write', inputSchema: obj({ nodeId: s, nodeIds: sa }) },
  { name: 'runGroup', description: '异步整组原地并发运行（跳过静态提示词、绝不产生空壳节点，防重入）', access: 'write', category: 'write', inputSchema: obj({ groupId: s, memberIds: sa }) },
  { name: 'stopRun', description: '停止指定nodeId、groupId或全部运行中任务', access: 'write', category: 'write', inputSchema: obj({ nodeId: s, groupId: s }) },
]

export const CANVAS_OPTIONAL_READ_TOOLS = new Set<string>(['pingGateway', 'listModels', 'listPresets', 'listSkills'])
export const MCP_ALL_TOOLS: readonly McpToolSchema[] = [...MCP_READ_TOOLS, ...MCP_WRITE_TOOLS]
export const MCP_READ_TOOL_NAMES = new Set<string>(MCP_READ_TOOLS.map((t) => t.name))
export const MCP_WRITE_TOOL_NAMES = new Set<string>(MCP_WRITE_TOOLS.map((t) => t.name))

export function mcpCapabilitiesPayload(allowWrite: boolean, canvasOpen = true) {
  return {
    protocolVersion: 1,
    canvasOpen,
    allowWriteAndGenerate: allowWrite,
    instructions: MCP_WORKSPACE_INSTRUCTIONS,
    tools: [...MCP_ALL_TOOLS],
    denied: allowWrite ? [] : MCP_WRITE_TOOLS.map((t) => t.name),
  }
}
