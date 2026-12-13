/**
 * 从产物下载失败错误中提取并规范化可重试的 HTTP(S) 媒体地址。
 *
 * 既支持新失败记录里显式落盘的 `retryableOutputUrls`，也兼容旧失败节点 / 旧生成历史
 * 仅留下红字报错文案时的 `https?://...` 链接提取（绝不重新调生图，只重下已有产物）。
 */

const HTTP_URL_RE = /https?:\/\/[^\s"'<>：，。；、）)】》]+/gi
const TRAILING_PUNCT_RE = /[：:.,;)\]}>，。；、）)】》]+$/

function sanitizeUrl(raw: string): string | null {
  const cleaned = raw.trim().replace(TRAILING_PUNCT_RE, '')
  if (!cleaned) return null
  try {
    const parsed = new URL(cleaned)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.href
  } catch {
    return null
  }
}

export function extractHttpMediaUrls(text: string | undefined | null): string[] {
  if (!text) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const match of text.matchAll(HTTP_URL_RE)) {
    const normalized = sanitizeUrl(match[0])
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    out.push(normalized)
  }
  return out
}

export function normalizeRetryableArtifactUrls(
  urls?: readonly string[] | null,
  fallbackText?: string | null,
): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  if (Array.isArray(urls)) {
    for (const item of urls) {
      if (typeof item !== 'string') continue
      const normalized = sanitizeUrl(item)
      if (!normalized || seen.has(normalized)) continue
      seen.add(normalized)
      out.push(normalized)
    }
  }
  if (out.length === 0 && fallbackText) {
    for (const url of extractHttpMediaUrls(fallbackText)) {
      if (seen.has(url)) continue
      seen.add(url)
      out.push(url)
    }
  }
  return out
}
