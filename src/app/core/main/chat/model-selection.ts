import type { AiConfig, ModelConfig } from '@/app/core/setting/config'

export interface GroupedChatModel {
  configKey: string
  configTitle: string
  model: ModelConfig
}

export function findGroupedChatModel(models: GroupedChatModel[], selected: string) {
  return models.find(({ configKey, model }) => model.id === selected || `${configKey}-${model.id}` === selected)
}

export interface ModelChangeMarker {
  fromModel: string
  toModel: string
  appliesNextTurn: boolean
}

export function collectGroupedChatModels(aiModelList?: AiConfig[]) {
  const models: GroupedChatModel[] = []

  for (const config of aiModelList || []) {

    if (config.models?.length) {
      for (const model of config.models) {
        if (model.modelType === 'chat' && model.model) {
          models.push({
            configKey: config.key,
            configTitle: config.title,
            model,
          })
        }
      }
      continue
    }

    if ((config.modelType === 'chat' || !config.modelType) && config.model) {
      models.push({
        configKey: config.key,
        configTitle: config.title,
        model: {
          id: config.key,
          model: config.model,
          modelType: config.modelType || 'chat',
          temperature: config.temperature,
          topP: config.topP,
          voice: config.voice,
          enableStream: config.enableStream,
          maxTokens: config.maxTokens,
          contextWindow: config.contextWindow,
          tokenLimitParam: config.tokenLimitParam,
        },
      })
    }
  }

  return models
}

export function parseModelChangeMarker(content?: string): ModelChangeMarker | null {
  if (!content) return null
  try {
    const marker = JSON.parse(content) as Partial<ModelChangeMarker>
    if (typeof marker.fromModel !== 'string' || typeof marker.toModel !== 'string') {
      return null
    }
    return {
      fromModel: marker.fromModel,
      toModel: marker.toModel,
      appliesNextTurn: marker.appliesNextTurn === true,
    }
  } catch {
    return null
  }
}
