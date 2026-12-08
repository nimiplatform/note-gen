import { requireNoteGenScope } from './session'
import { describeEffectiveSelection, NOTEGEN_SLOT_IDS, type NoteGenSlotId } from './slots'

async function readSlotSelection(
  scope: ReturnType<typeof requireNoteGenScope>,
  slotId: NoteGenSlotId,
  capabilityContract: string,
) {
  const snapshot = await scope.client.aiConfig.get({ slotId })
  scope.signal.throwIfAborted()
  const selection = snapshot.effectiveSelections.find(
    item => item.capabilityContract === capabilityContract && item.state === 'ready',
  )
  return selection ? { slotId, label: describeEffectiveSelection(selection) || 'Nimi AI' } : null
}

export async function readNimiModelChoices() {
  const scope = requireNoteGenScope()
  const [main, embed, rerank, transcribe, speech] = await Promise.all([
    readSlotSelection(scope, NOTEGEN_SLOT_IDS.main, 'text.generate'),
    readSlotSelection(scope, NOTEGEN_SLOT_IDS.embed, 'text.embed'),
    readSlotSelection(scope, NOTEGEN_SLOT_IDS.rerank, 'text.rerank'),
    readSlotSelection(scope, NOTEGEN_SLOT_IDS.transcribe, 'audio.transcribe'),
    readSlotSelection(scope, NOTEGEN_SLOT_IDS.speech, 'audio.synthesize'),
  ])
  scope.signal.throwIfAborted()
  return {
    aiModelList: main
      ? [{ key: main.slotId, title: main.label, model: main.label, modelType: 'chat' as const }]
      : [],
    primaryModel: main ? main.slotId : '',
    editorModel: main ? main.slotId : '',
    completionModel: main ? main.slotId : '',
    embeddingModel: embed ? embed.slotId : '',
    audioModel: speech ? speech.slotId : '',
    sttModel: transcribe ? transcribe.slotId : '',
    rerankingModel: rerank ? rerank.slotId : '',
  }
}
