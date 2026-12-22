import type OpenAI from 'openai'
import type { ReasoningEffort } from '@/app/core/setting/config'
import type { NimiAppAIConfigSelection } from '@nimiplatform/sdk/ai'
import type {
  NimiLocalAppTextMessage,
  NimiLocalAppTextTurnInput,
  NimiLocalAppTextTurnSpecInput,
} from '@nimiplatform/sdk/app'
import { requireNoteGenScope } from './session'
import { createWorkspaceTaskSignal } from './workspace-tasks'
import { uploadNoteImage } from './image'
import { NOTEGEN_SLOT_IDS } from './slots'
import type { OpenAICompatibleClient } from '@/lib/nimi/chat-types'

type Request = OpenAI.Chat.ChatCompletionCreateParams
type Chunk = OpenAI.Chat.Completions.ChatCompletionChunk

async function turnSpecInput(
  body: Request,
  scope: ReturnType<typeof requireNoteGenScope>,
  signal: AbortSignal,
): Promise<NimiLocalAppTextTurnSpecInput> {
  const calls = new Map<string, string>()
  async function convert(message: Request['messages'][number]): Promise<NimiLocalAppTextMessage> {
    const role = message.role
    if (role === 'tool') {
      const toolName = calls.get(message.tool_call_id)
      if (!toolName || typeof message.content !== 'string') throw new Error('The tool reply has no matching call or text.')
      return { role: 'assistant', text: '', turnItems: [{ type: 'tool-result', toolResult: {
        toolCallId: message.tool_call_id, toolName, result: message.content,
      } }] }
    }
    if (role === 'function') throw new Error('NoteGen requires named tool calls.')
    if (role === 'user' && Array.isArray(message.content)) {
      const parts = []
      for (const part of message.content) {
        if (part.type === 'text') {
          if (part.text) parts.push({ type: 'text' as const, text: part.text })
        } else if (part.type === 'image_url') {
          const url = part.image_url.url
          if (url.startsWith('data:')) {
            const image = await fetch(url, { signal }).then(response => response.blob())
            parts.push(await uploadNoteImage(scope, image, signal))
          } else {
            parts.push({ type: 'image-url' as const, url })
          }
        } else throw new Error('Unsupported content in a NoteGen text turn: ' + part.type)
      }
      return { role, text: '', parts }
    }
    const text = typeof message.content === 'string' ? message.content
      : message.content?.map(part => part.type === 'text' ? part.text : '').join('') ?? ''
    if (role === 'assistant' && message.tool_calls?.length) {
      const turnItems = message.tool_calls.map(call => {
        calls.set(call.id, call.function.name)
        return { type: 'output' as const, output: { type: 'tool-call' as const, toolCall: {
          id: call.id, name: call.function.name, arguments: JSON.parse(call.function.arguments),
        } } }
      })
      const details = 'reasoning_details' in message && Array.isArray(message.reasoning_details) ? message.reasoning_details : []
      const continuity = details.filter(detail => detail?.type === 'reasoning-continuity').map(detail => ({
        type: 'output' as const, output: { type: 'reasoning-continuity' as const, carrier: detail.carrier },
      }))
      return { role, text: '', turnItems: [
        ...continuity,
        ...(text ? [{ type: 'output' as const, output: { type: 'text' as const, text } }] : []),
        ...turnItems,
      ] }
    }
    return { role: role === 'developer' ? 'system' : role, text }
  }
  const messages: NimiLocalAppTextMessage[] = []
  for (const message of body.messages) {
    signal.throwIfAborted()
    messages.push(await convert(message))
  }
  const tools = body.tools?.map(tool => ({ type: 'function' as const, name: tool.function.name,
    description: tool.function.description, inputSchema: JSON.parse(JSON.stringify(tool.function.parameters ?? {})) }))
  const choice = body.tool_choice
  const toolChoice = typeof choice === 'object' ? { type: 'tool' as const, name: choice.function.name } : choice
  return { messages, tools, toolChoice, temperature: body.temperature ?? undefined,
    maxTokens: body.max_completion_tokens ?? body.max_tokens ?? undefined, topP: body.top_p ?? undefined,
    frequencyPenalty: body.frequency_penalty ?? undefined, presencePenalty: body.presence_penalty ?? undefined,
    stop: typeof body.stop === 'string' ? [body.stop] : body.stop ?? undefined,
    seed: body.seed ?? undefined,
    ...(body.response_format?.type === 'json_object' ? { responseFormat: { type: 'json-object' as const } } : {}),
  }
}

const finish = (reason: 'length' | 'stop' | 'tool-calls' | 'content-filter') =>
  reason === 'tool-calls' ? 'tool_calls' : reason === 'content-filter' ? 'content_filter' : reason

export function createNoteGenChatClient(
  effort?: ReasoningEffort,
  selection: NimiAppAIConfigSelection = { slotId: NOTEGEN_SLOT_IDS.main },
): OpenAICompatibleClient {
  const scope = requireNoteGenScope()
  const resolvedSelection: NimiAppAIConfigSelection = {
    slotId: NOTEGEN_SLOT_IDS.main,
    ...selection,
  }
  const create = async (body: Request, options?: { signal?: AbortSignal }) => {
    const signal = createWorkspaceTaskSignal(scope.signal, options?.signal)
    signal.throwIfAborted()
    const base = await turnSpecInput(body, scope, signal)
    signal.throwIfAborted()
    const reasoning: NimiLocalAppTextTurnSpecInput['reasoning'] = effort === 'none' ? { activation: 'disabled' } :
      effort ? { activation: 'required', effort: effort === 'max' ? 'maximum' : effort } : undefined
    const spec: NimiLocalAppTextTurnSpecInput = { ...base, ...(reasoning ? { reasoning } : {}) }
    const created = Math.floor(Date.now() / 1000)
    if (!body.stream) {
      const { output, traceId } = await scope.client.ai.scenario.execute(
        { type: 'text-generate', ...spec },
        { signal, selection: resolvedSelection },
      )
      signal.throwIfAborted()
      if (output.type !== 'text-generate') throw new Error('Unexpected Nimi text result.')
      const content = output.items.filter(item => item.type === 'text').map(item => item.text).join('')
      const tool_calls = output.items.filter(item => item.type === 'tool-call').map(({ toolCall }) => ({
        id: toolCall.id, type: 'function' as const, function: { name: toolCall.name, arguments: JSON.stringify(toolCall.arguments) },
      }))
      return { id: traceId, created, model: body.model, object: 'chat.completion', choices: [{
        index: 0, finish_reason: finish(output.finishReason), logprobs: null,
        message: { role: 'assistant', content, refusal: null, ...(tool_calls.length ? { tool_calls } : {}) },
      }] }
    }
    const turnInput: NimiLocalAppTextTurnInput = { ...spec, selection: resolvedSelection }
    const subscription = await scope.client.ai.text.streamTurn(turnInput)
    const cancel = () => { void subscription.cancel().catch(() => {}) }
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) { cancel(); signal.throwIfAborted() }
    async function* stream(): AsyncGenerator<Chunk> {
      let terminal = false
      let toolIndex = 0
      try {
        for await (const event of subscription) {
          signal.throwIfAborted()
          if (event.type === 'failed') throw Object.assign(new Error(event.actionHint), { reasonCode: event.reasonCode })

          let delta: Chunk['choices'][number]['delta'] = {}
          if (event.type === 'reasoning-continuity') delta = Object.assign(delta, { reasoning_details: [{ type: 'reasoning-continuity', carrier: event.carrier }] })
          if (event.type === 'delta') delta = { content: event.text }
          if (event.type === 'reasoning-summary') delta = Object.assign(delta, { reasoning_content: event.text })
          if (event.type === 'tool-call') delta = { tool_calls: [{ index: toolIndex++, id: event.toolCall.id,
            type: 'function', function: { name: event.toolCall.name, arguments: JSON.stringify(event.toolCall.arguments) } }] }
          terminal = event.type === 'completed'
          yield { id: event.traceId, model: body.model, created, object: 'chat.completion.chunk',
            choices: [{ index: 0, delta, finish_reason: event.type === 'completed' ? finish(event.finishReason) : null }] }
          if (terminal) return
        }
        throw new Error('Nimi ended the stream before completing the turn.')
      } finally {
        signal.removeEventListener('abort', cancel)
        if (!terminal && !signal.aborted) cancel()
      }
    }
    return stream()
  }
  return { chat: { completions: { create: create as OpenAICompatibleClient['chat']['completions']['create'] } },
    models: { list: async () => { throw new Error('Choose a text model with the Nimi button at the edge of the window.') } } }
}
