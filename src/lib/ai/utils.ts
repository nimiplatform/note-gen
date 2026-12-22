import { getNimiShell } from '@nimiplatform/app-shell'
import { loadWebSearchSettings } from '@/lib/web-search/settings'
import { createNoteGenChatClient } from '@/lib/nimi/chat'
import { requireNoteGenScope } from '@/lib/nimi/session'
import { describeEffectiveSelection, NOTEGEN_SLOT_IDS, supportsNoteImage } from '@/lib/nimi/slots'
import { toast } from "@/hooks/use-toast";
import { Store } from "@/lib/nimi/preferences";
import type OpenAI from 'openai';
import { AiConfig } from "@/app/core/setting/config";
import { readFile } from "@tauri-apps/plugin-fs";
import { platform } from "@tauri-apps/plugin-os";
import type { OpenAICompatibleClient } from '@/lib/nimi/chat-types';
import {
  AGENT_CORE_PROMPT_VERSION,
  isManagedAgentSystemPrompt,
} from './system-prompt';
import { createTranslator, type AbstractIntlMessages } from 'next-intl';
import { DEFAULT_LOCALE, LANGUAGE_STORAGE_KEY, loadMessagesWithFallback, normalizeLocale } from '@/i18n/config';
import fallbackCommonMessages from '../../../messages/common/zh.json';

/**
 * 获取当前的prompt内容
 */
export async function getPromptContent(): Promise<string> {
  const store = await Store.load('store.json')
  const currentPromptId = await store.get<string>('currentPromptId')
  let promptContent = ''
  
  if (currentPromptId) {
    const promptList = await store.get<Array<{id: string, content: string}>>('promptList')
    if (promptList) {
      const currentPrompt = promptList.find(prompt => prompt.id === currentPromptId)
      if (currentPrompt && currentPrompt.content) {
        promptContent = currentPrompt.content
      }
    }
  }
  
  return promptContent
}

/**
 * 获取 Agent 系统提示词
 */
export async function getSystemPromptContent(): Promise<string> {
  const store = await Store.load('store.json')
  const extension = await store.get<string>('agentSystemPromptExtension')
  if (typeof extension === 'string') {
    return extension.trim()
  }

  const legacySystemPrompt = await store.get<string>('systemPrompt')
  const migratedExtension = typeof legacySystemPrompt === 'string'
    && !isManagedAgentSystemPrompt(legacySystemPrompt)
    ? legacySystemPrompt.trim()
    : ''

  await store.set('agentSystemPromptExtension', migratedExtension)
  await store.set('agentCorePromptVersion', AGENT_CORE_PROMPT_VERSION)
  await store.save()
  return migratedExtension
}

/**
 * 获取AI设置
 */
export async function getAISettings(slot = 'primaryModel'): Promise<AiConfig | undefined> {
  return readTextConfiguration(slot === 'imageMethodModel')
}

export async function getAISettingsByModelId(modelId: string): Promise<AiConfig | undefined> {
  void modelId
  return readTextConfiguration()
}

async function readTextConfiguration(needsImage = false): Promise<AiConfig | undefined> {
  const scope = requireNoteGenScope()
  const slotId = NOTEGEN_SLOT_IDS.main
  const snapshot = await scope.client.aiConfig.get({ slotId })
  scope.signal.throwIfAborted()
  const selection = snapshot.effectiveSelections.find(item => item.capabilityContract === 'text.generate')
  if (selection?.state !== 'ready' || (needsImage && !supportsNoteImage(selection))) return undefined
  const search = await loadWebSearchSettings()
  scope.signal.throwIfAborted()
  const label = describeEffectiveSelection(selection) || 'Nimi AI'
  const profile = selection.capabilityProfile
  const nimiReasoning = profile?.detail?.oneofKind === 'text' ? profile.detail.text.reasoning : undefined
  const revision = snapshot.record?.revision || snapshot.revision || undefined
  return {
    enableWebSearch: search.basicEnabled || search.thirdPartyEnabled,
    enableBasicWebSearch: search.basicEnabled,
    enableThirdPartyWebSearch: search.thirdPartyEnabled,
    webSearchProviderOrder: search.providerOrder,
    webSearchApiKeys: search.apiKeys,
    webSearchProvider: search.provider,
    nimiReasoning,
    key: slotId,
    title: label,
    model: label,
    enableStream: true,
    contextWindow: profile?.contextWindowTokens,
    nimiConfigRevision: revision,
  }
}

export async function getEditorAISettings(): Promise<AiConfig | undefined> {
  return getAISettings()
}

export function getChatTokenLimitParams(
  config?: Pick<AiConfig, 'maxTokens' | 'tokenLimitParam'>
): { max_completion_tokens?: number; max_tokens?: number } {
  if (!config?.maxTokens || config.maxTokens < 1) return {}

  return config.tokenLimitParam === 'max_tokens'
    ? { max_tokens: config.maxTokens }
    : { max_completion_tokens: config.maxTokens }
}

/**
 * 检查AI服务配置是否有效
 */
export function hasTextConfiguration(config: AiConfig | undefined): boolean {
  if (config) return true
  const shell = getNimiShell()
  if (shell) {
    shell.requireRuntime({ action: 'ai', slotId: NOTEGEN_SLOT_IDS.main })
    return false
  }
  const zh = normalizeLocale(localStorage.getItem(LANGUAGE_STORAGE_KEY)) === 'zh'
  toast({ title: zh ? '写作助手' : 'Writing assistant',
    description: zh ? '点窗口边缘的 Nimi 按钮，选择文本模型。' : 'Choose a text model with the Nimi button at the edge of the window.',
    variant: 'destructive' })
  return false
}

/**
 * 将图片 URL 转换为 base64 格式
 */
export async function convertImageToBase64(imageUrl: string): Promise<string | null> {
  try {
    // 如果已经是 base64 格式，直接返回
    if (imageUrl.startsWith('data:image')) {
      return imageUrl
    }

    // 从 convertFileSrc 生成的 URL 中提取文件路径
    let filePath = imageUrl

    try {
      const url = new URL(imageUrl)
      filePath = decodeURIComponent(url.pathname)
      if (platform() === 'windows' && filePath.startsWith('/')) {
        filePath = filePath.substring(1)
      }
    } catch {
      filePath = imageUrl
    }

    // 读取文件
    const fileData = await readFile(filePath)

    // 转换为 base64
    const base64 = btoa(
      new Uint8Array(fileData).reduce((data, byte) => data + String.fromCharCode(byte), '')
    )

    // 根据文件扩展名确定 MIME 类型
    let mimeType = 'image/png'
    if (filePath.toLowerCase().endsWith('.jpg') || filePath.toLowerCase().endsWith('.jpeg')) {
      mimeType = 'image/jpeg'
    } else if (filePath.toLowerCase().endsWith('.gif')) {
      mimeType = 'image/gif'
    } else if (filePath.toLowerCase().endsWith('.webp')) {
      mimeType = 'image/webp'
    }

    return `data:${mimeType};base64,${base64}`
  } catch (error) {
    console.error('Failed to convert image to base64:', error)
    return null
  }
}

/**
 * 处理AI请求错误
 */
export async function handleAIError(
  error: unknown,
  showToast = true,
  operation: 'aiRequestFailed' | 'embeddingRequestFailed' = 'aiRequestFailed',
): Promise<string | null> {
  const errorMessage = error instanceof Error
    ? error.message
    : typeof error === 'string'
      ? error
      : typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'
        ? error.message
        : ''
  // 检查是否是取消请求的错误，如果是则静默处理
  if (errorMessage === 'Request was aborted.' || (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  )) {
    // 静默处理取消请求，不显示任何消息
    return null
  }
  let locale = DEFAULT_LOCALE
  let messages: AbstractIntlMessages = { common: fallbackCommonMessages }
  try {
    locale = normalizeLocale(typeof window === 'undefined' ? null : localStorage.getItem(LANGUAGE_STORAGE_KEY))
    messages = await loadMessagesWithFallback(locale)
  } catch {
    // 错误提示不能因语言资源加载失败而丢失原始请求错误。
  }
  const t = createTranslator({ locale, messages, namespace: 'common.requestErrors' })
  const title = t(operation)
  const description = errorMessage.trim() || t('unknownError')

  if (showToast) {
    toast({
      title,
      description,
      variant: 'destructive',
      classNames: { title: 'break-words', description: 'whitespace-pre-wrap [overflow-wrap:anywhere]' },
    })
  }
  
  return `${title}: ${description}`
}

/**
 * 为不同AI类型准备消息
 * @param text 用户输入文本（如果提供了 baseMessages，此参数将作为最后一条用户消息）
 * @param baseMessages 基础消息数组（如对话历史），如果提供，将合并到返回结果中
 */
export async function prepareMessages(
  text: string,
  baseMessages?: OpenAI.Chat.ChatCompletionMessageParam[],
  options?: {
    conversationId?: number
    workspaceId?: string
    useMemory?: boolean
  }
): Promise<{
  messages: OpenAI.Chat.ChatCompletionMessageParam[],
  geminiText?: string
}> {
  // 获取当前 Prompt 模板
  let promptContent = await getPromptContent()

  const currentChatState = (await import('@/stores/chat')).default.getState()
  const shouldUseMemory = options?.useMemory
    ?? !currentChatState.isTemporaryConversation

  if (shouldUseMemory) {
    try {
      const { memoryContextService } = await import('@/lib/context/loader')
      // 确定用于检索记忆的查询文本
      let queryText = text || ''
      if (baseMessages && baseMessages.length > 0) {
        const lastUserMessage = [...baseMessages].reverse().find(message => message.role === 'user')
        if (lastUserMessage) {
          queryText = typeof lastUserMessage.content === 'string'
            ? lastUserMessage.content
            : queryText
        }
      }

      if (queryText) {
        const memoryContext = await memoryContextService.getMemoryContext({
          query: queryText,
          conversationId: options?.conversationId
            ?? currentChatState.currentConversationId
            ?? undefined,
          workspaceId: options?.workspaceId,
        })
        const memoryPrompt = memoryContextService.formatMemoryContext(memoryContext)
        if (memoryPrompt) {
          promptContent += '\n\n' + memoryPrompt
        }
      }
    } catch (error) {
      console.error('Failed to load memory context:', error)
    }
  }

  // 如果提供了基础消息数组，直接使用它
  if (baseMessages && baseMessages.length > 0) {
    // 检查是否已经有 system 消息
    const hasSystemMessage = baseMessages.some(msg => msg.role === 'system')

    const messages: OpenAI.Chat.ChatCompletionMessageParam[] = []

    // 如果需要添加 system prompt 且当前没有 system 消息
    if (promptContent && !hasSystemMessage) {
      messages.push({
        role: 'system',
        content: promptContent
      })
    }

    // 添加所有基础消息
    messages.push(...baseMessages)

    // 添加系统提示词（如果有且原消息中没有）
    if (promptContent && hasSystemMessage) {
      // 如果已有 system 消息，合并内容
      const firstSystemIndex = messages.findIndex(msg => msg.role === 'system')
      if (firstSystemIndex !== -1) {
        const existingContent = typeof messages[firstSystemIndex].content === 'string'
          ? messages[firstSystemIndex].content
          : ''
        messages[firstSystemIndex] = {
          role: 'system',
          content: existingContent + '\n\n' + promptContent
        }
      }
    }

    return { messages, geminiText: undefined }
  }

  // 定义消息数组（旧逻辑，保持向后兼容）
  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = []
  let geminiText: string | undefined

  if (promptContent) {
    messages.push({
      role: 'system',
      content: promptContent
    })
  }

  messages.push({
    role: 'user',
    content: text
  })

  return { messages, geminiText }
}

/**
 * 创建OpenAI客户端，适用于所有AI类型
 */
export async function createOpenAIClient(config?: AiConfig): Promise<OpenAICompatibleClient> {
  return createNoteGenChatClient(config?.reasoningEffort, {
    slotId: NOTEGEN_SLOT_IDS.main,
    ...(config?.nimiConfigRevision ? { expectedRevision: config.nimiConfigRevision } : {}),
  })
}

type ReasoningAssistantToolCallMessage = OpenAI.Chat.ChatCompletionAssistantMessageParam & {
  reasoning_content?: string
  reasoning_details?: unknown[]
}

/**
 * 思考模型在工具调用后的续请求中，需要原样回传本轮 reasoning_content。
 * 空正文使用空字符串，以兼容要求 assistant content 非 null 的 OpenAI 兼容接口。
 */
export function createAssistantToolCallMessage(
  content: string,
  toolCalls: OpenAI.Chat.ChatCompletionMessageToolCall[],
  reasoningContent?: string,
  reasoningDetails?: unknown[]
): ReasoningAssistantToolCallMessage {
  return {
    role: 'assistant',
    content,
    tool_calls: toolCalls,
    ...(reasoningContent ? { reasoning_content: reasoningContent } : {}),
    ...(reasoningDetails?.length ? { reasoning_details: reasoningDetails } : {}),
  }
}

export async function createChatCompletionStreamWithToolChoiceFallback(
  client: OpenAICompatibleClient,
  params: OpenAI.Chat.ChatCompletionCreateParamsStreaming,
  options?: { signal?: AbortSignal }
): Promise<AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>> {
  return client.chat.completions.create(params, options)
}

function applyTextParameters<T extends OpenAI.Chat.ChatCompletionCreateParams>(params: T, config?: AiConfig): T {
  if (params.max_completion_tokens != null || params.max_tokens != null) return params
  return { ...getChatTokenLimitParams(config), ...params }
}

export function withProviderCompatibleSampling<const T extends OpenAI.Chat.ChatCompletionCreateParams>(
  params: T,
  aiConfig?: AiConfig
): T {
  return applyTextParameters(params, aiConfig)
}

export function withFastAiRequestOptions<const T extends OpenAI.Chat.ChatCompletionCreateParams>(
  params: T,
  aiConfig?: AiConfig
): T {
  return applyTextParameters(params, aiConfig)
}

export function withEditorFastAiRequestOptions<const T extends OpenAI.Chat.ChatCompletionCreateParams>(
  params: T,
  aiConfig?: AiConfig
): T {
  return withFastAiRequestOptions(params, aiConfig)
}
