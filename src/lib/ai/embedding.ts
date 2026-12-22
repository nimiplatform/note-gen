import { requireNoteGenScope } from '@/lib/nimi/session'
import { NOTEGEN_SLOT_IDS } from '@/lib/nimi/slots'
import { createWorkspaceTaskSignal } from '@/lib/nimi/workspace-tasks'

export type NoteEmbedding = { vector: number[]; spaceId: string }
const observedSpaces = new WeakMap<AbortSignal, string>()
export function observedEmbeddingSpace() {
  return observedSpaces.get(requireNoteGenScope().signal)
}
type Purpose = 'retrieval-query' | 'retrieval-document'

async function configured(contract: 'text.embed' | 'text.rerank', signal?: AbortSignal) {
  const scope = requireNoteGenScope()
  const effectiveSignal = createWorkspaceTaskSignal(scope.signal, signal)
  effectiveSignal.throwIfAborted()
  const slotId = contract === 'text.embed' ? NOTEGEN_SLOT_IDS.embed : NOTEGEN_SLOT_IDS.rerank
  const snapshot = await scope.client.aiConfig.get({ slotId })
  effectiveSignal.throwIfAborted()
  return snapshot.effectiveSelections.some(selection => selection.capabilityContract === contract && selection.state === 'ready')
}

export const checkRerankModelAvailable = () => configured('text.rerank')

export async function fetchEmbeddings(
  texts: string[],
  purpose: Purpose = 'retrieval-document',
  signal?: AbortSignal,
): Promise<NoteEmbedding[]> {
  if (!texts.length) return []
  const scope = requireNoteGenScope()
  const effectiveSignal = createWorkspaceTaskSignal(scope.signal, signal)
  effectiveSignal.throwIfAborted()
  const batch: NoteEmbedding[] = []
  for (let offset = 0; offset < texts.length; offset += 16) {
    effectiveSignal.throwIfAborted()
    const { output } = await scope.client.ai.scenario.execute({
      type: 'text-embed', inputs: texts.slice(offset, offset + 16), purpose,
    }, { signal: effectiveSignal, selection: { slotId: NOTEGEN_SLOT_IDS.embed } })
    effectiveSignal.throwIfAborted()
    if (output.type !== 'text-embed') throw new Error('Expected a text embedding result.')
    if (batch.length && batch[0].spaceId !== output.spaceId) throw new Error('The embedding space changed during indexing.')
    batch.push(...output.vectors.map(vector => ({ vector: [...vector], spaceId: output.spaceId })))
  }
  if (!scope.signal.aborted && batch.length) {
    observedSpaces.set(scope.signal, batch[0].spaceId)
  }
  return batch
}

export async function fetchEmbedding(
  text: string,
  options?: { silent?: boolean; purpose?: Purpose; signal?: AbortSignal },
): Promise<NoteEmbedding | null> {
  if (!text.trim() || !await configured('text.embed', options?.signal)) return null
  return (await fetchEmbeddings([text], options?.purpose ?? 'retrieval-query', options?.signal))[0]
}

export async function rerankDocuments<T extends { id: number; filename: string; content: string; similarity: number }>(
  query: string,
  documents: T[],
  relevanceThreshold = 0.1,
  signal?: AbortSignal,
): Promise<T[]> {
  if (!documents.length || !await configured('text.rerank', signal)) return documents
  const scope = requireNoteGenScope()
  const effectiveSignal = createWorkspaceTaskSignal(scope.signal, signal)
  effectiveSignal.throwIfAborted()
  const { output } = await scope.client.ai.scenario.execute({
    type: 'text-rerank', query, documents: documents.map(doc => doc.content),
  }, { signal: effectiveSignal, selection: { slotId: NOTEGEN_SLOT_IDS.rerank } })
  effectiveSignal.throwIfAborted()
  if (output.type !== 'text-rerank') throw new Error('Expected ranked documents from Nimi.')
  const scores = output.results.map(row => row.relevanceScore)
  const min = Math.min(...scores), max = Math.max(...scores)
  return output.results.flatMap(({ index, relevanceScore }) => {
    const similarity = min >= 0 && max <= 1 ? relevanceScore : min < 0 ? 1 / (1 + Math.exp(-relevanceScore)) : relevanceScore / max
    return similarity >= relevanceThreshold ? [{ ...documents[index], similarity }] : []
  })
}
