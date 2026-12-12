import type { NimiAppScope } from '@nimiplatform/app-shell'

export async function uploadNoteImage(scope: NimiAppScope, blob: Blob, signal: AbortSignal) {
  const mimeType = blob.type
  if (mimeType !== 'image/png' && mimeType !== 'image/jpeg' && mimeType !== 'image/webp' && mimeType !== 'image/gif') {
    throw new Error('Use a PNG, JPEG, WebP or GIF image.')
  }
  signal.throwIfAborted()
  const { artifactId } = await scope.client.ai.artifacts.uploadStream({ body: blob, mimeType, signal })
  signal.throwIfAborted()
  return { type: 'artifact-ref', artifactId, mediaType: mimeType } as const
}
