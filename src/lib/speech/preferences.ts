import type { SpeechMode, TranscriptionMode } from './types.ts'

export function normalizeTranscriptionMode(value: unknown): TranscriptionMode {
  // Previous Auto already permitted the selected model. Never relax Local only.
  return value === 'auto' || value === 'model' ? 'model' : 'local'
}

export function normalizeSpeechMode(value: unknown): SpeechMode {
  if (value === 'local' || value === 'model' || value === 'auto') {
    return value
  }

  return 'auto'
}
