import type { NimiDeclaredAiSlot } from '@nimiplatform/app-shell'
import type { NimiAIConfigEffectiveSelection } from '@nimiplatform/sdk/ai'

export const NOTEGEN_APP_ID = 'io.github.nimiplatform.note-gen'

export const NOTEGEN_SLOT_IDS = {
  main: 'main',
  embed: 'embed',
  rerank: 'rerank',
  transcribe: 'transcribe',
  speech: 'speech',
} as const

export type NoteGenSlotId = (typeof NOTEGEN_SLOT_IDS)[keyof typeof NOTEGEN_SLOT_IDS]

export const NOTEGEN_AI_SLOTS: readonly NimiDeclaredAiSlot[] = [
  {
    slotId: NOTEGEN_SLOT_IDS.main,
    capabilityContract: 'text.generate',
    label: 'Writing & Chat Model',
    description: 'Generate summaries, draft edits, and power the writing assistant.',
    required: true,
  },
  {
    slotId: NOTEGEN_SLOT_IDS.embed,
    capabilityContract: 'text.embed',
    label: 'Embedding Model',
    description: 'Index Markdown notes for semantic knowledge search.',
  },
  {
    slotId: NOTEGEN_SLOT_IDS.rerank,
    capabilityContract: 'text.rerank',
    label: 'Rerank Model',
    description: 'Re-rank retrieved knowledge base results by relevance.',
  },
  {
    slotId: NOTEGEN_SLOT_IDS.transcribe,
    capabilityContract: 'audio.transcribe',
    label: 'Transcription Model',
    description: 'Convert voice recordings into Markdown text.',
  },
  {
    slotId: NOTEGEN_SLOT_IDS.speech,
    capabilityContract: 'audio.synthesize',
    label: 'Speech Model',
    description: 'Read notes aloud with synthesized speech.',
  },
]

export function describeEffectiveSelection(
  selection: NimiAIConfigEffectiveSelection | undefined,
): string {
  if (!selection?.resource) return ''
  if (selection.resource.oneofKind === 'local') {
    return selection.resource.local.label || selection.resource.local.loadoutRef
  }
  if (selection.resource.oneofKind === 'external') {
    return (
      selection.resource.external.target.displayName
      || selection.resource.external.target.modelName
      || selection.resource.external.target.targetRef
    )
  }
  if (selection.resource.oneofKind === 'cloud') {
    return (
      selection.resource.cloud.target.label
      || selection.resource.cloud.target.target.modelId
    )
  }
  return ''
}
