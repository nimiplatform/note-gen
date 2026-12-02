import { requireNoteGenScope } from './session'

export async function readNimiModelChoices() {
  const scope = requireNoteGenScope()
  const models = await scope.client.aiConfig.get({ includeRecords: true })
  scope.signal.throwIfAborted()
  const selected = models.record?.configRef ?? ''
  const available = (capability: string) => models.effectiveSelections.some(item => item.capabilityContract === capability && item.state === 'ready')
  return {
    aiModelList: (models.records ?? []).map(record => ({ key: record.configRef, title: record.name, model: record.name, modelType: 'chat' as const })),
    primaryModel: selected,
    editorModel: selected,
    completionModel: selected,
    embeddingModel: available('text.embed') ? selected : '',
    audioModel: available('audio.synthesize') ? selected : '',
    sttModel: available('audio.transcribe') ? selected : '',
    rerankingModel: available('text.rerank') ? selected : '',
  }
}
