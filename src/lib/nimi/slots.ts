import type { NimiAIConfigEffectiveSelection } from '@nimiplatform/sdk/ai'

export const NOTEGEN_APP_ID = 'io.github.nimiplatform.note-gen'

export const NOTEGEN_SLOT_IDS = {
  main: 'main',
  embed: 'embed',
  rerank: 'rerank',
  transcribe: 'transcribe',
  speech: 'speech',
  ocr: 'ocr',
} as const

export type NoteGenSlotId = (typeof NOTEGEN_SLOT_IDS)[keyof typeof NOTEGEN_SLOT_IDS]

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

export function supportsNoteImage(selection: NimiAIConfigEffectiveSelection) {
  const resource = selection.resource
  if (resource?.oneofKind === 'local') return resource.local.configuredFeatures.includes('input.image')
  if (resource?.oneofKind === 'cloud') return resource.cloud.target.supportedFeatures.includes('input.image')
  if (resource?.oneofKind === 'external') return resource.external.target.supportedFeatures.includes('input.image')
  return false
}
