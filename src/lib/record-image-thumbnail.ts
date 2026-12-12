import { createRecordMedia, readRecordMedia, recordMediaExists, recordImageType, removeRecordMedia } from './nimi/record-media'

const THUMBNAIL_DIR = 'thumbnail/records'
const DEFAULT_THUMBNAIL_MAX_SIZE = 360
export const RECORD_PREVIEW_SIZE = 96
const THUMBNAIL_QUALITY = 0.78
const RESOLVED_IMAGE_SRC_RE = /^(?:https?:|data:|blob:|asset:|tauri:|file:)/i
const RECORD_IMAGE_PATH_RE = /^(?:image|screenshot)\//

const thumbnailPromises = new Map<string, Promise<string | null>>()
let thumbnailGenerationTail = Promise.resolve()

function scheduleThumbnailGeneration(task: () => Promise<string | null>) {
  const scheduledTask = thumbnailGenerationTail.then(task)
  thumbnailGenerationTail = scheduledTask.then(
    () => undefined,
    () => undefined
  )
  return scheduledTask
}

function normalizeRecordImagePath(src: string) {
  const path = src.trim().replace(/^\/+/, '')

  if (!path || RESOLVED_IMAGE_SRC_RE.test(path) || !RECORD_IMAGE_PATH_RE.test(path)) {
    return null
  }

  return path
}

function hashPath(path: string) {
  let hash = 2166136261

  for (let i = 0; i < path.length; i += 1) {
    hash ^= path.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }

  return (hash >>> 0).toString(36)
}

function getSafeBaseName(path: string) {
  const filename = path.split('/').pop() ?? 'image'
  const baseName = filename.replace(/\.[^.]+$/, '') || 'image'

  return baseName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)
}

function getThumbnailPath(path: string, maxSize: number, extension: 'webp' | 'png') {
  return `${THUMBNAIL_DIR}/${getSafeBaseName(path)}-${hashPath(path)}-${maxSize}.${extension}`
}

async function findExistingThumbnailPath(imagePath: string, maxSize: number) {
  const webpPath = getThumbnailPath(imagePath, maxSize, 'webp')
  if (await recordMediaExists(webpPath)) {
    return `/${webpPath}`
  }

  const pngPath = getThumbnailPath(imagePath, maxSize, 'png')
  if (await recordMediaExists(pngPath)) {
    return `/${pngPath}`
  }

  return null
}

async function loadImage(blob: Blob) {
  const objectUrl = URL.createObjectURL(blob)
  const image = new window.Image()
  image.decoding = 'async'
  image.src = objectUrl

  try {
    if (image.decode) {
      await image.decode()
    } else {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve()
        image.onerror = () => reject(new Error('Image decode failed'))
      })
    }

    return { image, objectUrl }
  } catch (error) {
    URL.revokeObjectURL(objectUrl)
    throw error
  }
}

function getThumbnailDimensions(image: HTMLImageElement, maxSize: number) {
  const width = image.naturalWidth || image.width
  const height = image.naturalHeight || image.height
  const ratio = Math.min(1, maxSize / Math.max(width, height))

  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  }
}

async function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, type, quality)
  })
}

async function createThumbnailBlob(image: HTMLImageElement, maxSize: number) {
  const canvas = document.createElement('canvas')
  const dimensions = getThumbnailDimensions(image, maxSize)
  canvas.width = dimensions.width
  canvas.height = dimensions.height

  const context = canvas.getContext('2d', { alpha: true })
  if (!context) {
    return null
  }

  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, dimensions.width, dimensions.height)

  const webpBlob = await canvasToBlob(canvas, 'image/webp', THUMBNAIL_QUALITY)
  if (webpBlob) {
    return { blob: webpBlob, extension: 'webp' as const }
  }

  const pngBlob = await canvasToBlob(canvas, 'image/png')
  return pngBlob ? { blob: pngBlob, extension: 'png' as const } : null
}

async function generateRecordImageThumbnail(imagePath: string, maxSize: number) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return null
  }

  const existingThumbnailPath = await findExistingThumbnailPath(imagePath, maxSize)
  if (existingThumbnailPath) {
    return existingThumbnailPath
  }

  const bytes = await readRecordMedia(imagePath)
  const blob = new Blob([bytes], { type: recordImageType(imagePath) })
  const { image, objectUrl } = await loadImage(blob)

  try {
    const thumbnail = await createThumbnailBlob(image, maxSize)
    if (!thumbnail) {
      return null
    }

    const thumbnailPath = getThumbnailPath(imagePath, maxSize, thumbnail.extension)
    const arrayBuffer = await thumbnail.blob.arrayBuffer()
    await createRecordMedia(thumbnailPath, new Uint8Array(arrayBuffer))

    return `/${thumbnailPath}`
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export async function getCachedRecordImageThumbnailPath(src: string, maxSize = DEFAULT_THUMBNAIL_MAX_SIZE) {
  const imagePath = normalizeRecordImagePath(src)
  if (!imagePath) {
    return null
  }

  const preferredThumbnail = await findExistingThumbnailPath(imagePath, maxSize)
  if (preferredThumbnail || maxSize === DEFAULT_THUMBNAIL_MAX_SIZE) {
    return preferredThumbnail
  }

  return findExistingThumbnailPath(imagePath, DEFAULT_THUMBNAIL_MAX_SIZE)
}

export async function getRecordImageThumbnailPath(src: string, maxSize = DEFAULT_THUMBNAIL_MAX_SIZE) {
  const imagePath = normalizeRecordImagePath(src)
  if (!imagePath) {
    return null
  }

  const cacheKey = `${imagePath}:${maxSize}`
  const cachedPromise = thumbnailPromises.get(cacheKey)
  if (cachedPromise) {
    return cachedPromise
  }

  const thumbnailPromise = scheduleThumbnailGeneration(() => generateRecordImageThumbnail(imagePath, maxSize))
    .catch(() => null)

  thumbnailPromises.set(cacheKey, thumbnailPromise)

  const thumbnailPath = await thumbnailPromise
  if (!thumbnailPath) {
    thumbnailPromises.delete(cacheKey)
  }

  return thumbnailPath
}

export async function removeRecordThumbnails(imagePath: string) {
  for (const size of [RECORD_PREVIEW_SIZE, DEFAULT_THUMBNAIL_MAX_SIZE]) {
    const key = imagePath + ':' + size
    await thumbnailPromises.get(key)
    thumbnailPromises.delete(key)
    for (const format of ['webp', 'png'] as const) {
      await removeRecordMedia(getThumbnailPath(imagePath, size, format))
    }
  }
}
