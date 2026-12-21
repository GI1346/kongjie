import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const baseConfig = require(path.join(root, '.dependency-cruiser.cjs'))
const temp = mkdtempSync(path.join(os.tmpdir(), 'qinghua-architecture-'))

function write(relative, source) {
  const target = path.join(temp, relative)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, source, 'utf8')
}

try {
  write(
    'src/features/storyboard/probe.ts',
    "import '../../domain/canvas/probe'\n",
  )
  write(
    'src/pages/StoryboardPage/probe.ts',
    "import '../../app/workbenchHosts/StoryboardCanvasHost'\n",
  )
  write(
    'src/pages/EcommercePage/probe.ts',
    "import '../../domain/canvas/probe'\n",
  )
  write(
    'src/features/shared/probe.ts',
    "import '../../workbenches/canvas/probe'\n",
  )
  write(
    'src/app/AppShell.tsx',
    "import '../workbenches/canvas/probe'\n",
  )
  write('src/domain/canvas/probe.ts', 'export const canvasProbe = true\n')
  write('src/workbenches/canvas/probe.ts', 'export const canvasProbe = true\n')
  write(
    'src/app/workbenchHosts/StoryboardCanvasHost.ts',
    'export const storyboardCanvasHostProbe = true\n',
  )

  write('src/loop/a.ts', "import './b'\n")
  write('src/loop/b.ts', "import './a'\n")
  write('src/allowed/types.ts', "import type { T } from './value'\nexport type U = T\n")
  write('src/allowed/value.ts', "import './types'\nexport type T = number\n")
  write('src/allowed/lazy.ts', "export const load = () => import('./entry')\n")
  write('src/allowed/entry.ts', "import './lazy'\n")
  write('src/workbenches/canvas/nodes/a/a.ts', "import '../b/b'\nimport './helper'\n")
  write('src/workbenches/canvas/nodes/a/helper.ts', 'export const helper = true\n')
  write('src/workbenches/canvas/nodes/b/b.ts', 'export const b = true\n')

  const config = {
    forbidden: baseConfig.forbidden,
    options: {
      doNotFollow: { path: 'node_modules' },
      tsPreCompilationDeps: true,
    },
  }
  const configPath = path.join(temp, 'dependency-cruiser.cjs')
  writeFileSync(
    configPath,
    `module.exports = ${JSON.stringify(config, null, 2)}\n`,
    'utf8',
  )

  /**
   * 从装好的包里读 bin 路径，别写死文件名：
   * dependency-cruiser 在 18.x 里把 `bin/dependency-cruise.mjs` 改成了
   * `bin/dependency-cruiser.mjs`，而 package.json 的 `^18.2.0` 允许这种漂移，
   * 于是"能装上但架构门禁找不到入口"。以包自己声明的 bin 为准。
   */
  const depcruisePkg = path.join(root, 'node_modules', 'dependency-cruiser')
  const depcruiseMeta = JSON.parse(
    readFileSync(path.join(depcruisePkg, 'package.json'), 'utf8'),
  )
  const depcruiseBin =
    depcruiseMeta.bin?.depcruise ??
    depcruiseMeta.bin?.['dependency-cruise'] ??
    'bin/dependency-cruiser.mjs'
  const depcruise = path.join(depcruisePkg, depcruiseBin)
  const run = spawnSync(
    process.execPath,
    [depcruise, 'src', '--config', configPath],
    {
      cwd: temp,
      encoding: 'utf8',
    },
  )
  const output = `${run.stdout}\n${run.stderr}`
  if (output.includes('src/allowed/') || output.includes('nodes/a/helper.ts')) {
    throw new Error(`合法依赖触发了架构告警\n${output}`)
  }
  const expectedRules = [
    'no-runtime-cycles',
    'no-node-cross-talk',
    'app-shell-no-workbench',
    'storyboard-no-canvas-runtime',
    'storyboard-no-app-host',
    'ecommerce-no-canvas-runtime',
    'no-shared-to-workbench',
  ]
  const missing = expectedRules.filter((name) => !output.includes(name))
  if (run.status === 0) {
    throw new Error('architecture fixtures unexpectedly passed')
  }
  if (missing.length > 0) {
    throw new Error(
      `architecture fixtures did not trigger: ${missing.join(', ')}\n${output}`,
    )
  }
  console.log(
    `architecture rule reverse-check passed: ${expectedRules.join(', ')}`,
  )

  const ports = readFileSync(path.join(root, 'src/platform/ports.ts'), 'utf8')
  const tableBlock = ports.slice(
    ports.indexOf('export type TableName ='),
    ports.indexOf('export interface Row'),
  )
  const tsTables = [...tableBlock.matchAll(/\|\s*'([^']+)'/g)].map(
    (match) => match[1],
  )
  const sqlite = readFileSync(
    path.join(root, 'shared-store/src/sqlite.rs'),
    'utf8',
  )
  const rustBlock = sqlite.match(
    /pub const TABLE_NAMES: \[&str; (\d+)\] = \[([\s\S]*?)\];/,
  )
  if (!rustBlock) throw new Error('找不到 Rust TABLE_NAMES 白名单')
  const rustTables = [...rustBlock[2].matchAll(/"([^"]+)"/g)].map(
    (match) => match[1],
  )
  const declaredCount = Number(rustBlock[1])
  if (declaredCount !== rustTables.length) {
    throw new Error(
      `Rust TABLE_NAMES 声明 ${declaredCount} 张，实际 ${rustTables.length} 张`,
    )
  }
  const tsSet = new Set(tsTables)
  const rustSet = new Set(rustTables)
  const missingInRust = tsTables.filter((table) => !rustSet.has(table))
  const missingInTs = rustTables.filter((table) => !tsSet.has(table))
  if (missingInRust.length || missingInTs.length) {
    throw new Error(
      `共享存储表名不一致：Rust 缺 ${missingInRust.join(', ') || '无'}；TS 缺 ${
        missingInTs.join(', ') || '无'
      }`,
    )
  }
  console.log(`storage table parity passed: ${tsTables.length} tables`)

  // Rust 单体文件行数上限（只许下降，防再次膨胀回 5000 行巨文件）
  const rustBudgets = [
    ['src-tauri/src/lib.rs', 500],
    ['shared-store/src/lib.rs', 1560],
    ['shared-store/src/sqlite.rs', 2015],
  ]
  const rustViolations = []
  for (const [rel, maxLines] of rustBudgets) {
    const content = readFileSync(path.join(root, rel), 'utf8')
    const lineCount = content.split(/\r?\n/).length
    if (lineCount > maxLines) {
      rustViolations.push(`${rel}: ${lineCount} > ${maxLines}`)
    }
  }
  if (rustViolations.length > 0) {
    throw new Error(`Rust 文件行数超出冻结上限：${rustViolations.join('; ')}`)
  }
  console.log(`rust file-size budgets passed: ${rustBudgets.length} files`)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
