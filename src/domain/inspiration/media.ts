import { imageMimeFromBytes } from '../shared/imageMime'
import { isPublicHttpUrl } from '../shared/publicUrl'

/** Only map the known GitHub CDN path forms; arbitrary sites are never rewritten. */
export function inspirationMediaUrls(raw: string): string[] {
  if (!isPublicHttpUrl(raw)) return []
  const url = new URL(raw)
  const segments = url.pathname.split('/').filter(Boolean)
  let mirror = ''
  if (url.hostname === 'raw.githubusercontent.com' && segments.length >= 4) {
    const [owner, repo, ref, ...path] = segments
    mirror = 'https://cdn.jsdelivr.net/gh/' + owner + '/' + repo + '@' + ref + '/' + path.join('/')
  } else if (url.hostname === 'cdn.jsdelivr.net' && segments[0] === 'gh' && segments.length >= 4) {
    const [repo, ref] = segments[2]!.split('@')
    if (repo && ref) mirror = 'https://raw.githubusercontent.com/' + segments[1] + '/' + repo + '/' + ref + '/' + segments.slice(3).join('/')
  }
  const legacyWater = /^(?:https:\/\/cdn\.jsdelivr\.net\/gh\/BaYue-SYJ\/shuixian-prompts@main|https:\/\/raw\.githubusercontent\.com\/BaYue-SYJ\/shuixian-prompts\/main)\/shuixian-unified\/(images\/[^?#]+)/i.exec(raw)
  return [...new Set([...(legacyWater ? ['https://r2.qqsrc.com/' + legacyWater[1] + url.search] : []), raw, ...(mirror ? [mirror + url.search] : [])])]
}

/** Require an image response and supported magic bytes; actual bytes decide MIME (some upstream .jpg files are PNG). */
export function validatedInspirationMime(bytes: Uint8Array, declared: string): string | null {
  const header = declared.split(';')[0]!.trim().toLowerCase()
  if (!header.startsWith('image/') || bytes.length < 12) return null
  let sniffed = imageMimeFromBytes(bytes)
  if (!sniffed && new TextDecoder().decode(bytes.slice(4, 8)) === 'ftyp') {
    const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0)
    if (size >= 16 && size <= bytes.length) {
      const type = new TextDecoder().decode(bytes.slice(8, 12))
      const brands = Array.from({ length: Math.min(64, Math.floor((size - 16) / 4)) }, (_, i) => new TextDecoder().decode(bytes.slice(16 + i * 4, 20 + i * 4)))
      if ([type, ...brands].some(brand => brand === 'avif' || brand === 'avis')) sniffed = 'image/avif'
    }
  }
  return ['image/png','image/jpeg','image/webp','image/gif','image/avif'].includes(sniffed) ? sniffed : null
}
