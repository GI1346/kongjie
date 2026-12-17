import { describe, it, expect, vi } from 'vitest'
import { assetFileName, downloadAsset, downloadAssetsToFolder, safeFilePrefix, uniqueAssetFileNames } from './downloadAsset'
import type { AssetPort, FilePort } from '../../../platform/ports'

/**
 * 下载素材（用户 2026-09-18）。
 *
 * 之所以值得单测：这条路径有**三种结局**，而它们的用户可见行为完全不同——
 * `missing`（素材不在库里）要说「已不在素材库」，`failed`（落盘出错）说「下载失败」，
 * 成功则安静。把它们合并成「一律静默」是最省事也最坑的写法：
 * 用户点了没反应，只能怀疑是功能坏了。
 */
function deps(
  over: {
    bytes?: Uint8Array | null
    mime?: string
    saveThrows?: boolean
    remoteUrl?: string | null
    saveFromUrlVia?: 'saved' | 'opened'
    saveFromUrlThrows?: boolean
  } = {},
) {
  const saved: { name: string; blob: Blob }[] = []
  const fromUrl: { url: string; name: string }[] = []
  const assets: AssetPort = {
    read: vi.fn(async () =>
      over.bytes === null ? null : { bytes: over.bytes ?? new Uint8Array([1, 2, 3]), mime: over.mime ?? 'image/png' },
    ),
    readUrl: vi.fn(async () =>
      over.remoteUrl ? { url: over.remoteUrl, mime: 'video/mp4' } : null,
    ),
  }
  const files: FilePort = {
    pickFile: vi.fn(async () => null),
    saveFile: vi.fn(async (name: string, blob: Blob) => {
      if (over.saveThrows) throw new Error('disk full')
      saved.push({ name, blob })
    }),
    saveFromUrl: vi.fn(async (url: string, name: string) => {
      if (over.saveFromUrlThrows) throw new Error('拿不到字节')
      fromUrl.push({ url, name })
      return over.saveFromUrlVia ?? 'saved'
    }),
  }
  return { assets, files, saved, fromUrl }
}

describe('assetFileName', () => {
  it('按 mime 定扩展名，并带上 hash 前 8 位（两次下载不会混成 "(1)"）', () => {
    expect(assetFileName('abcdef1234567890', 'image/png')).toBe('空界-abcdef12.png')
    expect(assetFileName('abcdef1234567890', 'video/mp4')).toBe('空界-abcdef12.mp4')
    expect(assetFileName('abcdef1234567890', 'image/jpeg')).toBe('空界-abcdef12.jpg')
  })

  it('不认识的 mime → .bin（不猜，也不崩）', () => {
    expect(assetFileName('abcdef1234567890', 'application/octet-stream')).toBe('空界-abcdef12.bin')
  })

  it('★ 节点标题 1:1 直接做文件名（不拼乱码哈希），并去掉非法字符', () => {
    expect(assetFileName('abcdef1234567890', 'image/png', 'w2-12')).toBe('w2-12.png')
    expect(assetFileName('abcdef1234567890', 'image/png', '奶瓶主图 · 1/2')).toBe(
      '奶瓶主图 · 1-2.png',
    )
    expect(safeFilePrefix('CON')).toBe('_CON')
    expect(safeFilePrefix('   ')).toBe('空界')
  })

  it('★ uniqueAssetFileNames 保留画布原名，仅同批重名（忽略大小写）追加序号', () => {
    expect(
      uniqueAssetFileNames([
        { hash: '11111111', mime: 'image/png', title: 'w2-12' },
        { hash: '22222222', mime: 'image/png', title: 'w2-20' },
        { hash: '33333333', mime: 'image/png', title: 'W2-12' },
        { hash: '44444444', mime: 'image/png' },
      ]),
    ).toEqual(['w2-12.png', 'w2-20.png', 'W2-12 (2).png', '空界-44444444.png'])
  })

  it('★★ downloadAssetsToFolder 仅触发一次文件夹导出，按顺序与画布原名写入', async () => {
    const d = deps()
    const folderCalls: { folderName: string; names: string[] }[] = []
    d.files.saveFilesToFolder = vi.fn(async (folderName: string, files: readonly { name: string; blob: Blob }[]) => {
      folderCalls.push({ folderName, names: files.map((f) => f.name) })
      return { status: 'saved' as const, folderName, count: files.length }
    })
    const res = await downloadAssetsToFolder(
      d,
      [
        { hash: 'aaaaaaaa', title: 'w2-12' },
        { hash: 'bbbbbbbb', title: 'w2-20' },
        { hash: 'cccccccc', title: 'w2-12' },
      ],
      '主图组',
    )
    expect(res).toMatchObject({ ok: true, status: 'saved', savedCount: 3, missingCount: 0, openedCount: 0 })
    expect(folderCalls).toHaveLength(1)
    expect(folderCalls[0]!.folderName).toMatch(/^主图组_\d{8}_\d{4}$/)
    expect(folderCalls[0]!.names).toEqual(['w2-12.png', 'w2-20.png', 'w2-12 (2).png'])
  })
})

describe('downloadAsset', () => {
  it('素材在库里 → 落盘一次，文件名带 hash 前缀（拿回来能分辨是拿回来的第几张）', async () => {
    const d = deps()
    const r = await downloadAsset(d, 'abcdef1234567890')
    expect(r).toEqual({ ok: true, via: 'file' })
    expect(d.saved).toHaveLength(1)
    expect(d.saved[0]!.name).toBe('空界-abcdef12.png')
    // Blob 的 mime 取自素材本体，不是猜的
    expect(d.saved[0]!.blob.type).toBe('image/png')
  })

  it('★★ SVG 分层素材导出严格保留 .svg 扩展名与原始命名组和 text 元素', async () => {
    const rawSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><g id="title"><text>可编辑文字</text></g></svg>'
    const d = deps({ bytes: new TextEncoder().encode(rawSvg), mime: 'image/svg+xml' })
    expect(assetFileName('abcdef1234567890', 'image/svg+xml', '分层海报')).toBe('分层海报.svg')
    const r = await downloadAsset(d, 'abcdef1234567890', '分层海报')
    expect(r).toEqual({ ok: true, via: 'file' })
    expect(d.saved[0]!.name).toBe('分层海报.svg')
    expect(d.saved[0]!.blob.type).toBe('image/svg+xml')
    expect(await d.saved[0]!.blob.text()).toBe(rawSvg)
  })

  it('★ 素材不在库里 → missing（而不是静默成功）', async () => {
    const d = deps({ bytes: null })
    expect(await downloadAsset(d, 'deadbeefdeadbeef')).toEqual({ ok: false, reason: 'missing' })
    expect(d.saved).toHaveLength(0)
  })

  it('★ 落盘抛错 → failed（不把异常漏给调用方，也不假装成功）', async () => {
    const d = deps({ saveThrows: true })
    expect(await downloadAsset(d, 'abcdef1234567890')).toEqual({ ok: false, reason: 'failed' })
  })

  it('读素材本身抛错 → 当成 missing（读不到就是没有，不往上炸）', async () => {
    const assets: AssetPort = {
      read: vi.fn(async () => {
        throw new Error('indexeddb closed')
      }),
      readUrl: vi.fn(async () => null),
    }
    const files: FilePort = {
      pickFile: vi.fn(async () => null),
      saveFile: vi.fn(async () => {}),
      saveFromUrl: vi.fn(async () => 'saved' as const),
    }
    expect(await downloadAsset({ assets, files }, 'abcdef1234567890')).toEqual({
      ok: false,
      reason: 'missing',
    })
  })

  /**
   * 用户 2026-10-03：「刚刚生成的视频，节点的下载功能无法下载，显示素材不在素材库」。
   *
   * 视频成片托管在远端，`assets` 行里只有 `url`、没有字节 —— 「读不到字节」被误判成
   * 「这张素材不在库里」。下面三条把这条分岔钉死：有地址就不许报 missing。
   */
  it('★★ 只有远端地址（没有字节）→ 走远端下载，而不是报「不在素材库」', async () => {
    const d = deps({ bytes: null, remoteUrl: 'https://cdn.example.com/v.mp4' })
    expect(await downloadAsset(d, 'abcdef1234567890')).toEqual({ ok: true, via: 'file' })
    expect(d.saved).toHaveLength(0)
    expect(d.fromUrl).toEqual([
      { url: 'https://cdn.example.com/v.mp4', name: '空界-abcdef12.mp4' },
    ])
  })

  it('★★ 远端取不到字节（CORS 拦下）→ 交给浏览器，如实报 via=tab', async () => {
    const d = deps({
      bytes: null,
      remoteUrl: 'https://cdn.example.com/v.mp4',
      saveFromUrlVia: 'opened',
    })
    expect(await downloadAsset(d, 'abcdef1234567890')).toEqual({ ok: true, via: 'tab' })
  })

  it('远端这条路抛错 → failed（不假装成功，也不报成 missing）', async () => {
    const d = deps({ bytes: null, remoteUrl: 'https://cdn.example.com/v.mp4', saveFromUrlThrows: true })
    expect(await downloadAsset(d, 'abcdef1234567890')).toEqual({ ok: false, reason: 'failed' })
  })

  it('既没字节也没地址 → 才是真的 missing', async () => {
    const d = deps({ bytes: null, remoteUrl: null })
    expect(await downloadAsset(d, 'abcdef1234567890')).toEqual({ ok: false, reason: 'missing' })
    expect(d.fromUrl).toHaveLength(0)
  })
})
