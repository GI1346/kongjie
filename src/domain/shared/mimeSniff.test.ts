import { expect, it } from 'vitest'
import { resolveMediaMime } from './mimeSniff'

it('reads pasted and mislabeled images by signature without guessing unknown bytes', () => {
  expect(resolveMediaMime(Uint8Array.of(255, 216, 255, 224), 'application/octet-stream')).toBe('image/jpeg')
  expect(resolveMediaMime(Uint8Array.of(71, 73, 70, 56, 57, 97), 'image/png')).toBe('image/gif')
  expect(resolveMediaMime(Uint8Array.of(1), 'binary/octet-stream')).toBe('')
})
