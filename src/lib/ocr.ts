import { createNimiLocalAppRuntimeScenarioJobClient } from '@nimiplatform/sdk/app'
import { observeNimiRuntimeScenarioJob } from '@nimiplatform/sdk/runtime'
import { ScenarioType } from '@nimiplatform/sdk/runtime/generated'
import { uploadNoteImage } from './nimi/image'
import { requireNoteGenScope } from './nimi/session'
import { NOTEGEN_SLOT_IDS } from './nimi/slots'
import { createWorkspaceTaskSignal } from './nimi/workspace-tasks'

// Preserve NoteGen's recognition languages independently of the interface language.
const recognitionLanguages = ['chi_sim', 'chi_tra', 'eng', 'jpn', 'kor'] as const

export async function recognizeImageBlob(blob: Blob, request?: AbortSignal): Promise<string> {
  const scope = requireNoteGenScope()
  const signal = createWorkspaceTaskSignal(scope.signal, request)
  signal.throwIfAborted()
  const slotId = NOTEGEN_SLOT_IDS.ocr
  const snapshot = await scope.client.aiConfig.get({ slotId })
  signal.throwIfAborted()
  const selected = snapshot.effectiveSelections.find(item => item.capabilityContract === 'document.ocr')
  if (selected?.state !== 'ready' || selected.resource?.oneofKind !== 'local') return ''

  const { ai } = scope.client
  const { artifactId } = await uploadNoteImage(scope, blob, signal)
  const options = {
    routePolicy: 'local-only' as const,
    selection: {
      slotId,
      ...(snapshot.revision !== '0' && { expectedRevision: snapshot.revision }),
    },
  }
  const { job } = await ai.scenarioJobs.submit({
    type: 'document-ocr', imageArtifactId: artifactId, languages: recognitionLanguages,
  }, options)
  const { documentOcr } = await observeNimiRuntimeScenarioJob({
    ai: createNimiLocalAppRuntimeScenarioJobClient(ai, options),
    jobId: job.jobId,
    scenarioType: ScenarioType.DOCUMENT_OCR,
    signal,
    cancelSignal: signal,
    abortReason: 'NoteGen image recognition cancelled',
  })
  signal.throwIfAborted()
  if (documentOcr?.imageArtifactId !== artifactId) throw new Error('Text recognition returned a different image.')

  const lines: string[][] = []
  let previous = ''
  for (const word of documentOcr.words) {
    const line = word.blockIndex + '/' + word.lineIndex
    if (line !== previous) lines.push([])
    lines[lines.length - 1].push(word.text)
    previous = line
  }
  return lines.map(words => words.join(' ')).join('\n')
}
