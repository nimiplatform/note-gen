import type { SpeechCapabilities, SpeechCapabilityInput } from './types.ts'

export function getSpeechCapabilities({ audioModel }: SpeechCapabilityInput): SpeechCapabilities {
  const currentWindow = typeof window === 'undefined' ? undefined : window

  return {
    localTtsAvailable: Boolean(currentWindow?.speechSynthesis),
    modelTtsAvailable: Boolean(audioModel),
  }
}
