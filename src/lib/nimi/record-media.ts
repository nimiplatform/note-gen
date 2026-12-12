import { invokeShell } from '@nimiplatform/kit/shell/renderer/bridge'
import { isTauri } from '@tauri-apps/api/core'
import { BaseDirectory, exists, mkdir, readFile, remove, writeFile } from '@tauri-apps/plugin-fs'
import { requireNoteGenScope } from './session'

const appData = { baseDir: BaseDirectory.AppData }

export function isRecordMediaPath(path: string) {
  return /^(?:image|screenshot|recordings|thumbnail\/records)\//.test(path)
}

async function media<T>(action: 'read' | 'create' | 'exists' | 'remove', path: string, bytes?: Uint8Array): Promise<T> {
  const { signal } = requireNoteGenScope()
  const result = await invokeShell<T>('notegen.media.' + action, { path, bytes })
  signal.throwIfAborted()
  return result
}

export async function createRecordMedia(path: string, bytes: Uint8Array) {
  if (isTauri()) {
    await mkdir(path.slice(0, path.lastIndexOf('/')), { ...appData, recursive: true })
    await writeFile(path, bytes, appData)
    return
  }
  await media('create', path, bytes)
}

export function readRecordMedia(path: string) {
  return isTauri() ? readFile(path, appData) : media<Uint8Array<ArrayBuffer>>('read', path)
}

export async function saveRecordingFile(audio: Blob, signal: AbortSignal): Promise<string> {
  const formats: Record<string, string> = {
    wav: 'wav', mpeg: 'mp3', mp3: 'mp3', mp4: 'm4a', m4a: 'm4a',
    webm: 'webm', ogg: 'ogg', flac: 'flac', aac: 'aac',
  }
  const format = audio.type.split(';')[0].split('/')[1]?.replace(/^x-/, '')
  const path = `recordings/recording_${crypto.randomUUID()}.${formats[format] || 'webm'}`
  const bytes = new Uint8Array(await audio.arrayBuffer())
  signal.throwIfAborted()
  await createRecordMedia(path, bytes)
  signal.throwIfAborted()
  return path
}

export function recordMediaExists(path: string) {
  return isTauri() ? exists(path, appData) : media<boolean>('exists', path)
}

export async function removeRecordMedia(path: string) {
  if (isTauri()) {
    if (await exists(path, appData)) await remove(path, appData)
    return
  }
  const cache = previews.get(requireNoteGenScope().signal)
  await media('remove', path)
  const url = cache?.get(path)
  if (url) {
    URL.revokeObjectURL(url)
    cache?.delete(path)
  }
}

export function recordImageType(path: string) {
  const extension = path.split('.').pop()?.toLowerCase()

  switch (extension) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg'
    case 'png':
      return 'image/png'
    case 'gif':
      return 'image/gif'
    case 'webp':
      return 'image/webp'
    case 'svg':
      return 'image/svg+xml'
    case 'ico':
      return 'image/x-icon'
    case 'bmp':
      return 'image/bmp'
    default:
      return 'application/octet-stream'
  }
}

export function recordImageDataUrl(path: string, bytes: Uint8Array) {
  let binary = ''
  const chunkSize = 0x8000

  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize)
    binary += String.fromCharCode(...chunk)
  }

  return 'data:' + recordImageType(path) + ';base64,' + btoa(binary)
}

const previews = new WeakMap<AbortSignal, Map<string, string>>()

export async function recordImagePreview(path: string) {
  const { signal } = requireNoteGenScope()
  let cache = previews.get(signal)
  if (!cache) {
    const urls = new Map<string, string>()
    signal.addEventListener('abort', () => {
      for (const url of urls.values()) URL.revokeObjectURL(url)
      urls.clear()
    }, { once: true })
    cache = urls
    previews.set(signal, cache)
  }
  const current = cache.get(path)
  if (current) return current

  const bytes = await readRecordMedia(path)
  signal.throwIfAborted()
  const existing = cache.get(path)
  if (existing) return existing
  const url = URL.createObjectURL(new Blob([bytes], { type: recordImageType(path) }))
  cache.set(path, url)
  return url
}
