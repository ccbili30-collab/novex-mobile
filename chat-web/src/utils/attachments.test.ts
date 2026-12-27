import { describe, expect, it } from 'vitest'
import { formatFileSize, isSafeImageUrl } from './attachments'

describe('isSafeImageUrl', () => {
  it('allows safe raster data URLs, blob URLs, and http(s) URLs', () => {
    expect(isSafeImageUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true)
    expect(isSafeImageUrl('data:image/jpeg;base64,/9j/4AAQ')).toBe(true)
    expect(isSafeImageUrl('data:image/webp;base64,UklGRh4=')).toBe(true)
    expect(isSafeImageUrl('data:image/gif;base64,R0lGODlh')).toBe(true)
    expect(isSafeImageUrl('blob:http://127.0.0.1:5174/1234-5678')).toBe(true)
    expect(isSafeImageUrl('https://example.com/avatar.png')).toBe(true)
  })

  it('blocks SVG data URLs, HTML payloads, javascript URIs, and empty values', () => {
    expect(isSafeImageUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false)
    expect(isSafeImageUrl('data:image/svg+xml,<svg></svg>')).toBe(false)
    expect(isSafeImageUrl('data:text/html;base64,PHNjcmlwdD4=')).toBe(false)
    expect(isSafeImageUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeImageUrl('')).toBe(false)
    expect(isSafeImageUrl(undefined)).toBe(false)
  })
})

describe('formatFileSize', () => {
  it('formats byte, kilobyte, and megabyte sizes concisely', () => {
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(2048)).toBe('2.0 KB')
    expect(formatFileSize(2_621_440)).toBe('2.5 MB')
  })
})
