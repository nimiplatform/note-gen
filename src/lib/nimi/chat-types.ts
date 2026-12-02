import type OpenAI from 'openai'
import type { AiConfig, ReasoningEffort } from '@/app/core/setting/config'
import type { ModelsPage } from 'openai/resources/models'

export const REASONING_EFFORTS: readonly ReasoningEffort[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

export function getReasoningEfforts(config?: AiConfig): readonly ReasoningEffort[] {
  const capabilities = config?.nimiReasoning
  if (!capabilities) return []
  const efforts: ReasoningEffort[] = capabilities.supportsDisabled ? ['none'] : []
  for (const effort of capabilities.efforts) {
    if (effort !== 'model-default') efforts.push(effort === 'maximum' ? 'max' : effort)
  }
  return efforts
}

export function normalizeReasoningEffort(value: unknown): ReasoningEffort | undefined {
  return value === 'none'
    || value === 'minimal'
    || value === 'low'
    || value === 'medium'
    || value === 'high'
    || value === 'xhigh'
    || value === 'max'
    ? value
    : undefined
}

type ChatCompletionCreate = {
  (body: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming, options?: { signal?: AbortSignal }): Promise<OpenAI.Chat.ChatCompletion>
  (body: OpenAI.Chat.ChatCompletionCreateParamsStreaming, options?: { signal?: AbortSignal }): Promise<AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>>
}

export type OpenAICompatibleClient = {
  chat: {
    completions: {
      create: ChatCompletionCreate
    }
  }
  models: {
    list: (options?: { signal?: AbortSignal }) => Promise<ModelsPage>
  }
}

