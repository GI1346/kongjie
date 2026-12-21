/**
 * M1 真机冒烟：把「单测 + SSR 冒烟」覆盖不到的浏览器内交互跑一遍。
 * 用法：先 `npm run dev`，再 `node scripts/smoke.mjs`
 * 产物：.playwright-verify/*.png 截图 + 控制台结果表
 */
import { chromium } from 'playwright'
import { assertIsolatedStore } from './storeIsolation.mjs'
import { OUT, STORE_BASE, results, externalSkips, rec } from './smoke/support.mjs'
import { ALL_GROUPS } from './smoke/groups.mjs'
import { mkdirSync } from 'node:fs'

/* 冒烟会建项目 / 写预设 / 删行：开写前确认是隔离库，绝不碰用户真实数据（#1130 H4） */
await assertIsolatedStore(STORE_BASE)
mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({
  headless: process.env.KNIFE_WINDOW_CHECK !== '1',
  channel: process.env.SMOKE_BROWSER_CHANNEL || 'chrome',
  args: ['--no-proxy-server'],
})

const skippedGroups = new Set(
  [
    String(process.env.SMOKE_SKIP ?? ''),
    /*
     * #644 按参考产品删除了结果卡操作行、方案生成/历史和旧参数区。
     * 这些组验证的是已被产品决定移除的旧入口；底层纯函数仍由单测覆盖。
     * 新参数面板与生成链路分别由 G161 / G164 覆盖。
     */
    'g116',
    'g134',
    'g135',
    'g136',
    'g137',
    'g138',
    'g139',
    'g147',
    'g148',
    'g159',
    'g160',
  ]
    .join(',')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
)
try {
  for (const gfn of ALL_GROUPS) {
    if (process.env.SMOKE_ONLY && gfn.name !== process.env.SMOKE_ONLY) continue
    if (skippedGroups.has(gfn.name)) {
      console.log(`SKIP | ${gfn.name} | 按 SMOKE_SKIP 独立运行`)
      continue
    }
    /**
     * ⚠️ **每组各自兜异常**（2026-10-06 加）。
     *
     * 组里任何一次 `locator.click` 超时（`TimeoutError`）原先会**直接中断整轮** ——
     * 实测 G58 崩在"点击被 `AppShell` 的 `.body` 拦截"上（节点中心落在了工作区
     * 下面那条 15px 留白里），后面五十多组一条都没跑，而末行的 Node 报错看起来
     * 像"环境问题"。判据很清楚：**"这组没跑过" 不等于 "这组通过"**，
     * 静默中断会让人以为跑完了。这里记一条失败、继续下一组。
     */
    try {
      await gfn(browser)
    } catch (err) {
      const msg = String(err?.message ?? err)
      /**
       * ★ **环境失败要停下来如实说**（2026-10-12 加）。
       *
       * 实测（全量第 46 轮第五轮）：浏览器**瞬时崩了一次**，此后每一组都以
       * `browser.newContext: … browser has been closed` 失败 —— 于是末行变成
       * `635 passed / 84 failed / 719 total`，**看起来像 84 个产品缺陷**，
       * 而真相是"这一轮的结果整体不算数"。
       *
       * 这与上面那条注释同源、方向相反：**"这组没跑过"不等于"通过"，
       * 但"浏览器挂了"也不等于"这 84 组都坏了"**。故这里记**一条**环境失败就收工。
       */
      if (/browser has been closed|browser has disconnected|Target page, context or browser has been closed/i.test(msg)) {
        results.push({
          group: gfn.name,
          name: '★ 环境失败（浏览器已关闭 ⇒ 本轮结果不算数，重跑）',
          pass: false,
          detail: msg.slice(0, 300),
        })
        console.log(`\n⚠️ 环境失败：浏览器在 ${gfn.name} 处关闭 —— 这一轮的结果不算数，重跑。`)
        console.log(`  细节：${msg.slice(0, 240)}`)
        break
      }
      /**
       * 细节留 1600 字（原来 200）：Playwright 的点击超时里**最有用的那句**
       * （谁 intercept 了、元素可不可见）通常在第 6–12 行，截到 200 就正好把它切掉，
       * 于是"组内异常"只剩一句 Timeout（2026-10-06 实测：靠它定位 #313 的浮层遮挡时白跑一轮）。
       */
      rec(gfn.name, '★ 组内异常（该组没跑完 → 结果不算数）', false, msg.slice(0, 1600))
    }
  }
} finally {
  await browser.close()
}

const pass = results.filter((r) => r.pass).length
const fail = results.length - pass
console.log(`\n===== ${pass} passed / ${fail} failed / ${results.length} total / ${externalSkips.length} external skipped =====`)
for (const item of externalSkips) console.log(`SKIP(external) | [${item.group}] ${item.name} | ${item.reason}`)
if (results.some((r) => r.name.startsWith('★ 环境失败'))) {
  console.log('⚠️ 本轮以**环境失败**结束（浏览器关闭）—— 上面的 failed 数**不是产品缺陷数**，请重跑一轮。')
}
if (fail) {
  console.log('\n失败项：')
  for (const r of results.filter((x) => !x.pass)) console.log(` - [${r.group}] ${r.name} ${r.detail}`)
  process.exitCode = 1
}
