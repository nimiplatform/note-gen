import type { NimiShellElement } from '@nimiplatform/app-shell'
import { NOTEGEN_SLOT_IDS, type NoteGenSlotId } from './slots.ts'

// The shell already observes the declared slots. Execution still resolves the
// effective selection and its revision when the user starts a task.
export function readNimiModelChoices(shell: Pick<NimiShellElement, 'getSlotState'> | null) {
  function configured(id: NoteGenSlotId) {
    const slot = shell?.getSlotState(id)
    if (!slot?.modelName) return null
    if (typeof slot.ready === 'boolean') return slot.ready ? slot : null
    return (
      slot.posture === 'local-configured' || slot.posture === 'cloud-configured' || slot.posture === 'external-configured'
    ) ? slot : null
  }

  const main = configured(NOTEGEN_SLOT_IDS.main)
  const text = main?.slotId ?? ''
  return {
    aiModelList: main
      ? [{ key: text, title: main.modelName, model: main.modelName, modelType: 'chat' as const }]
      : [],
    primaryModel: text,
    editorModel: text,
    completionModel: text,
    markDescModel: text,
    imageMethodModel: text,
    embeddingModel: configured(NOTEGEN_SLOT_IDS.embed)?.slotId ?? '',
    audioModel: configured(NOTEGEN_SLOT_IDS.speech)?.slotId ?? '',
    sttModel: configured(NOTEGEN_SLOT_IDS.transcribe)?.slotId ?? '',
    rerankingModel: configured(NOTEGEN_SLOT_IDS.rerank)?.slotId ?? '',
  }
}
