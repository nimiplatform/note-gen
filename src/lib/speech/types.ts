export type TranscriptionMode = 'local' | 'model'

export type SpeechMode = 'auto' | 'local' | 'model'

export type SpeechEngine = 'local' | 'model'

export interface SpeechCapabilities {
  localTtsAvailable: boolean
  modelTtsAvailable: boolean
}

export interface SpeechCapabilityInput {
  audioModel: string
}

export interface SpeechEngineResolution {
  available: boolean
  engine: SpeechEngine
  reason: 'local-preferred' | 'model-fallback' | 'local-unavailable' | 'model-unavailable'
}
