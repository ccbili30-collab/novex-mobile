import type { ChatAttachment } from '../bridge/protocol'
import { extractDocumentFromBuffer } from './documentParser'

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\s]+$/i
const SAFE_HTTP_OR_BLOB_RE = /^(?:blob:|https?:\/\/)/i

const AVATAR_SIZE_PX = 96

export function isSafeImageUrl(url?: string): boolean {
  if (!url) return false
  const trimmed = url.trim()
  if (!trimmed) return false
  if (trimmed.toLowerCase().startsWith('data:image/svg')) return false
  return SAFE_DATA_IMAGE_RE.test(trimmed) || SAFE_HTTP_OR_BLOB_RE.test(trimmed)
}

export function formatFileSize(bytes: number): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0)
  if (safe < 1024) return `${Math.round(safe)} B`
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`
  return `${(safe / (1024 * 1024)).toFixed(1)} MB`
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('Failed to read file as data URL'))
      }
    }
    reader.onerror = () => reject(reader.error ?? new Error('File read error'))
    reader.readAsDataURL(file)
  })
}

function readAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer()
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result)
      } else {
        reject(new Error('ArrayBuffer read failed'))
      }
    }
    reader.onerror = () => reject(reader.error ?? new Error('File read error'))
    reader.readAsArrayBuffer(file)
  })
}

export async function readFileAsAttachment(
  file: File,
  id: string,
): Promise<ChatAttachment> {
  const mimeType = file.type || 'application/octet-stream'
  const isSafeRasterImage =
    mimeType.startsWith('image/') && !mimeType.toLowerCase().includes('svg')

  if (isSafeRasterImage) {
    let previewUrl: string | undefined
    try {
      const url = await readAsDataUrl(file)
      if (isSafeImageUrl(url)) {
        previewUrl = url
      }
    } catch {
      previewUrl = undefined
    }
    return {
      id,
      kind: 'image',
      name: file.name || 'image',
      mimeType,
      sizeBytes: file.size,
      docFormat: 'image',
      previewUrl,
    }
  }

  try {
    const buffer = await readAsArrayBuffer(file)
    const parsed = await extractDocumentFromBuffer(buffer, file.name || 'file', mimeType)
    return {
      id,
      kind: 'file',
      name: file.name || 'file',
      mimeType,
      sizeBytes: buffer.byteLength,
      docFormat: parsed.docFormat,
      textPreview: parsed.textPreview,
      extractedText: parsed.extractedText,
      extractedCharCount: parsed.extractedCharCount,
      pageCount: parsed.pageCount,
    }
  } catch {
    return {
      id,
      kind: 'file',
      name: file.name || 'file',
      mimeType,
      sizeBytes: file.size,
      docFormat: 'binary',
    }
  }
}

export async function resizeImageForAvatar(file: File): Promise<string | null> {
  const mimeType = file.type.toLowerCase()
  if (!mimeType.startsWith('image/') || mimeType.includes('svg')) {
    return null
  }
  if (typeof URL === 'undefined' || typeof Image === 'undefined') {
    return null
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Image decode failed'))
      el.src = objectUrl
    })

    const canvas = document.createElement('canvas')
    canvas.width = AVATAR_SIZE_PX
    canvas.height = AVATAR_SIZE_PX
    const ctx = canvas.getContext('2d')
    if (!ctx) return null

    const side = Math.min(img.width, img.height)
    const sx = Math.max(0, (img.width - side) / 2)
    const sy = Math.max(0, (img.height - side) / 2)
    ctx.drawImage(img, sx, sy, side, side, 0, 0, AVATAR_SIZE_PX, AVATAR_SIZE_PX)

    let dataUrl = canvas.toDataURL('image/webp', 0.86)
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.86)
    }
    return isSafeImageUrl(dataUrl) ? dataUrl : null
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

/** A portable, uncropped copy. Framing belongs to each placement, never to image import. */
export async function readArtImage(file: File, thumbnail = false): Promise<{ url: string; ratio: number; preview?: string } | null> {
  if (!file.type.toLowerCase().startsWith('image/') || file.type.toLowerCase().includes('svg')) return null
  if (typeof Image === 'undefined' || !globalThis.URL?.createObjectURL) return null
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = objectUrl
    await img.decode()
    const w = img.naturalWidth
    const h = img.naturalHeight
    if (!w || !h) return null
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    for (const limit of [2048, 1536, 1024]) {
      const scale = Math.min(1, limit / Math.max(w, h))
      canvas.width = Math.max(1, Math.round(w * scale))
      canvas.height = Math.max(1, Math.round(h * scale))
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      const url = canvas.toDataURL('image/webp', .91)
      if (url.length <= 1_450_000 && isSafeImageUrl(url)) {
        if (!thumbnail) return { url, ratio: w / h }
        // The full design belongs to its page. Only the small portrait follows the role into chat.
        const thumb = Math.min(1, 256 / Math.max(w, h))
        canvas.width = Math.max(1, Math.round(w * thumb))
        canvas.height = Math.max(1, Math.round(h * thumb))
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        return { url, ratio: w / h, preview: canvas.toDataURL('image/webp', .85) }
      }
    }
    return null
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export interface WallpaperImageAnalysis {
  dataUrl: string
  luminance: number
}

export async function analyzeWallpaperImage(file: File): Promise<WallpaperImageAnalysis | null> {
  if (!file.type.startsWith('image/') || file.type.toLowerCase().includes('svg')) return null
  if (typeof Image === 'undefined' || !globalThis.URL?.createObjectURL) return null

  let objectUrl: string | undefined
  try {
    objectUrl = URL.createObjectURL(file)
    const img = new Image()
    img.src = objectUrl
    await img.decode()
    const { naturalWidth: width, naturalHeight: height } = img
    if (!width || !height) return null
    const scale = Math.min(1, 1080 / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(img, 0, 0, canvas.width, canvas.height)

    let luminance = 0.5
    try {
      const sampleCanvas = document.createElement('canvas')
      sampleCanvas.width = 16
      sampleCanvas.height = 16
      const sctx = sampleCanvas.getContext('2d')
      if (sctx) {
        sctx.drawImage(canvas, 0, 0, 16, 16)
        const pixels = sctx.getImageData(0, 0, 16, 16).data
        let sum = 0
        const total = pixels.length / 4
        for (let i = 0; i < pixels.length; i += 4) {
          const r = pixels[i] / 255
          const g = pixels[i + 1] / 255
          const b = pixels[i + 2] / 255
          sum += 0.2126 * r + 0.7152 * g + 0.0722 * b
        }
        if (total > 0) luminance = Number((sum / total).toFixed(3))
      }
    } catch {
      luminance = 0.5
    }

    const webp = canvas.toDataURL('image/webp', 0.85)
    const url = webp.startsWith('data:image/webp;') ? webp : canvas.toDataURL('image/jpeg', 0.85)
    return isSafeImageUrl(url) ? { dataUrl: url, luminance } : null
  } catch {
    return null
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl)
  }
}
