# 浏览器冒烟测试

在隔离的测试数据库和开发前端已启动后运行 `node scripts/smoke.mjs`。设置 `SMOKE_ONLY=g17` 可单跑框选组。浏览器默认使用 Chrome，本机仅装有 Edge 时可设 `SMOKE_BROWSER_CHANNEL=msedge`。

Windows 上建议用 `node scripts/smoke-matrix.mjs g1 g17`。矩阵会在 `.playwright-verify/smoke-matrix/` 下为每组建立独立测试库，需要先构建 shared-store 的 debug 目标。请勿将运行目录指向日常使用的数据库。

## 添加测试

1. 在所属功能模块编写并导出具名函数。画布基础场景放在 basics，画布操作放在 canvas，渠道配置放在 routing，生成与流程分别放在 generation 和 workflows。
2. 素材、编辑、应用外壳和 Agent 分别使用 assets、editing、shell 和 agent。电商与漫剧分别使用 ecommerce 和 storyboard。
3. 在 groups.mjs 导入函数并加入 ALL_GROUPS。函数名用于命令行筛选和报告。历史 g22 仍未加入全量。继续遵守入口中保留的旧版分组跳过规则。
4. 通用浏览器、隔离库与断言辅助函数放在 support.mjs，避免在模块导入阶段启动浏览器或写库。运行 `npm test -- smokeMatrix` 检查注册表，再用矩阵运行变更的组。
