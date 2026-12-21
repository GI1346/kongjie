/** 工具 → 用户看得懂的一行标题。没登记的走兜底，不假装认识 */
const TOOL_LABEL: Record<string, string> = {
  readGraph: '已看画布',
  readAsset: '已读素材',
  readResult: '已读结果',
  curateReferences: '参考素材分析结束',
  askQuestions: '问题卡已发出',
  researchDesign: '联网调研完成',
  readPage: '已读网页',
  visualReview: '视觉验收完成',
  proposeTaskPlan: '执行计划已确认',
  updateTaskStep: '计划进度已更新',
  requestTaskConfirmation: '阶段确认已通过',
  applyPlan: '工作流已创建',
  updateNode: '已改节点参数',
  runNode: '已运行生成',
  runFrom: '已运行下游链',
  moveNodes: '已移动节点',
  arrangeNodes: '已排列节点',
  resizeNodes: '已调整节点尺寸',
  deleteNodes: '已删除节点',
  deleteEdges: '已取消连线',
  compareNodes: '已创建对比',
  sliceImage: '图片选区已处理',
  splitGrid: '已宫格切分',
  manageGroups: '分组已更新',
  runGroup: '已整组并发运行',
  stopRun: '已停止运行任务',
}

const TOOL_RUNNING_LABEL: Record<string, string> = {
  readGraph: '正在读取画布',
  readAsset: '正在读取素材',
  readResult: '正在读取结果',
  curateReferences: '正在分析参考',
  askQuestions: '正在整理问题',
  researchDesign: '正在联网调研',
  readPage: '正在读取网页',
  visualReview: '正在视觉验收',
  proposeTaskPlan: '正在整理任务计划',
  updateTaskStep: '正在更新任务进度',
  requestTaskConfirmation: '正在整理确认项',
  applyPlan: '正在创建节点和连线',
  updateNode: '正在修改节点参数',
  runNode: '正在运行生成',
  runFrom: '正在运行下游链',
  moveNodes: '正在移动节点',
  arrangeNodes: '正在排列节点',
  resizeNodes: '正在调整节点尺寸',
  deleteNodes: '正在删除节点',
  deleteEdges: '正在取消连线',
  compareNodes: '正在创建对比',
  sliceImage: '正在处理图片选区',
  splitGrid: '正在切分宫格',
  manageGroups: '正在管理分组',
  runGroup: '正在整组并发运行',
  stopRun: '正在停止运行任务',
}

const TOOL_PENDING_LABEL: Record<string, string> = {
  applyPlan: '准备创建节点和连线',
  runNode: '等待确认后生成',
  runFrom: '等待确认后运行下游链',
  runGroup: '等待确认后整组运行',
  requestTaskConfirmation: '等待你确认',
  askQuestions: '准备问题卡',
}

/** 还没有工具结果时的状态，不能说成“已完成”。 */
export function toolPendingLabel(tool: string): string {
  return TOOL_PENDING_LABEL[tool] ?? toolRunningLabel(tool)
}

/**
 * 失败时的标题。
 *
 * 为什么必须有这一份：标题是**在结果回来之前**按工具名定下的（`toConversation`
 * 先见到 assistant 的 toolCalls，再等到 tool 结果），所以一次失败的计划照样顶着
 * 「工作流已创建」——用户看到的是一张自相矛盾的卡（用户 2026-10-02 那个「重复让我
 * 确认、画布上什么都没有」的现场里，这就是最误导的一处）。失败要说失败。
 */
const TOOL_LABEL_FAILED: Record<string, string> = {
  readGraph: '看画布失败',
  readAsset: '读素材失败',
  readResult: '读结果失败',
  curateReferences: '参考分析没完成',
  askQuestions: '问题卡没发出',
  researchDesign: '联网调研没完成',
  readPage: '网页没读到',
  visualReview: '视觉验收没完成',
  proposeTaskPlan: '执行计划未确认',
  updateTaskStep: '计划进度没更新',
  requestTaskConfirmation: '阶段确认未通过',
  applyPlan: '工作流没建成',
  updateNode: '改参数失败',
  runNode: '生成失败',
  runFrom: '下游链运行失败',
  moveNodes: '移动节点失败',
  arrangeNodes: '排列节点失败',
  resizeNodes: '调整尺寸失败',
  deleteNodes: '删除节点失败',
  deleteEdges: '取消连线失败',
  compareNodes: '创建对比失败',
  sliceImage: '图片选区处理失败',
  splitGrid: '宫格切分失败',
  manageGroups: '分组操作失败',
  runGroup: '整组运行失败',
  stopRun: '停止任务失败',
}

export function toolLabel(tool: string): string {
  return TOOL_LABEL[tool] ?? `已调用 ${tool}`
}

export function toolRunningLabel(tool: string | undefined): string {
  if (!tool) return '正在思考'
  return TOOL_RUNNING_LABEL[tool] ?? `正在执行 ${tool}`
}

export function toolLabelOf(tool: string, failed: boolean): string {
  if (!failed) return toolLabel(tool)
  return TOOL_LABEL_FAILED[tool] ?? `${toolLabel(tool)}（没成功）`
}
