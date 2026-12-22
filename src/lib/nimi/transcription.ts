import { createNimiLocalAppRuntimeScenarioJobClient } from '@nimiplatform/sdk/app'
import { extractNimiRuntimeSpeechTranscriptionOutput } from '@nimiplatform/sdk/features/generation'
import { observeNimiRuntimeScenarioJob } from '@nimiplatform/sdk/runtime'
import { ScenarioType } from '@nimiplatform/sdk/runtime/generated'
import { convertToWav } from '../audio-converter'
import type { TranscriptionMode } from '../speech/types'
import type { NimiAppScope } from '@nimiplatform/app-shell'
import { NOTEGEN_SLOT_IDS } from './slots'
import { createWorkspaceTaskSignal } from './workspace-tasks'

export class TranscriptionUnavailable extends Error {
  constructor(readonly reason: 'localModelRequired' | 'noModelConfigured') {
    super(reason)
  }
}

export interface RecordingInput {
  audio: Blob
  mode: TranscriptionMode
  scope: NimiAppScope
}

export async function transcribeRecording({ audio: audioBlob, mode, scope }: RecordingInput): Promise<string> {
  const signal = createWorkspaceTaskSignal(scope.signal)
  signal.throwIfAborted()
  const { ai, aiConfig } = scope.client
  const slotId = NOTEGEN_SLOT_IDS.transcribe
  const snapshot = await aiConfig.get({ slotId })
  signal.throwIfAborted()
  const selected = snapshot.effectiveSelections.find(item => item.capabilityContract === 'audio.transcribe')
  if (selected?.state !== 'ready' || !selected.resource ||
      (mode === 'local' && selected.resource.oneofKind !== 'local')) {
    throw new TranscriptionUnavailable(mode === 'local' ? 'localModelRequired' : 'noModelConfigured')
  }
  const options = {
    ...(mode === 'local' && { routePolicy: 'local-only' as const }),
    selection: {
      slotId,
      expectedRevision: snapshot.revision,
      ...(selected.resource.oneofKind === 'local' && selected.localLoadoutRevision && {
        expectedLocalLoadoutRef: selected.resource.local.loadoutRef,
        expectedLocalLoadoutRevision: selected.localLoadoutRevision,
      }),
    },
  }
  const wav = audioBlob.type === 'audio/wav' ? audioBlob : await convertToWav(audioBlob)
  if (wav.type !== 'audio/wav') throw new Error('The recording could not be converted to WAV.')
  const body = new Uint8Array(await wav.arrayBuffer())
  signal.throwIfAborted()
  const { artifactId } = await ai.artifacts.uploadStream({ mimeType: 'audio/wav', body, signal })
  signal.throwIfAborted()
  const submitted = await ai.scenarioJobs.submit({
    type: 'speech-transcribe', language: '', prompt: '', responseFormat: '',
    mimeType: 'audio/wav', inputs: [{ role: 'source', ref: { artifactId }, mediaKind: 'audio' }],
  }, options)
  const observed = await observeNimiRuntimeScenarioJob({
    ai: createNimiLocalAppRuntimeScenarioJobClient(ai, options),
    jobId: submitted.job.jobId,
    scenarioType: ScenarioType.SPEECH_TRANSCRIBE,
    signal,
    cancelSignal: signal,
    abortReason: 'NoteGen session ended',
  })
  signal.throwIfAborted()
  const extracted = extractNimiRuntimeSpeechTranscriptionOutput(observed.output)
  return extracted.transcription?.text ?? extracted.text
}
