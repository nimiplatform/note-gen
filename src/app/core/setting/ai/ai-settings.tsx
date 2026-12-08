'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { getNimiShell, type NimiShellSlotState } from '@nimiplatform/app-shell'
import { useNoteGenSessionSnapshot } from '@/lib/nimi/session'
import { NOTEGEN_SLOT_IDS, type NoteGenSlotId } from '@/lib/nimi/slots'

function isChineseLocale(): boolean {
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh')
}

function sourceBadgeLabel(source: NimiShellSlotState['source'] | undefined, zh: boolean): string {
  if (source === 'local') return zh ? '本地' : 'Local'
  if (source === 'local-service') return zh ? '本地服务' : 'Local Service'
  if (source === 'cloud') return zh ? '云端' : 'Cloud'
  return zh ? '未配置' : 'Not set'
}

function readAllSlotStates(): Record<NoteGenSlotId, NimiShellSlotState | null> {
  const shell = getNimiShell()
  return {
    main: shell?.getSlotState(NOTEGEN_SLOT_IDS.main) ?? null,
    embed: shell?.getSlotState(NOTEGEN_SLOT_IDS.embed) ?? null,
    rerank: shell?.getSlotState(NOTEGEN_SLOT_IDS.rerank) ?? null,
    transcribe: shell?.getSlotState(NOTEGEN_SLOT_IDS.transcribe) ?? null,
    speech: shell?.getSlotState(NOTEGEN_SLOT_IDS.speech) ?? null,
  }
}

function SlotConfigRow({
  title,
  description,
  state,
  zh,
  pill,
  onChoose,
}: {
  title: string
  description: string
  state: NimiShellSlotState | null
  zh: boolean
  pill: ReactNode
  onChoose: () => void
}) {
  const modelLabel = state?.modelName || (zh ? '未选择模型' : 'No model selected')
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3.5 text-card-foreground">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{title}</span>
          <span className="rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">
            {sourceBadgeLabel(state?.source, zh)}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">{description}</p>
        <p className="truncate text-xs font-medium text-foreground/85">{modelLabel}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {pill}
        <button
          type="button"
          onClick={onChoose}
          className="rounded-md border bg-background px-2.5 py-1.5 text-xs font-medium hover:bg-muted focus-visible:outline"
        >
          {zh ? '选择模型' : 'Choose'}
        </button>
      </div>
    </div>
  )
}

export function AiSettings(props: { mobile?: boolean; embedded?: boolean }) {
  void props
  const snapshot = useNoteGenSessionSnapshot()
  const zh = isChineseLocale()
  const [slotStates, setSlotStates] = useState<Record<NoteGenSlotId, NimiShellSlotState | null>>(
    () => (typeof document === 'undefined'
      ? { main: null, embed: null, rerank: null, transcribe: null, speech: null }
      : readAllSlotStates()),
  )

  useEffect(() => {
    const refresh = () => setSlotStates(readAllSlotStates())
    refresh()
    document.addEventListener('nimi:slot-change', refresh)
    document.addEventListener('nimi:state-change', refresh)
    document.addEventListener('nimi:ready', refresh)
    return () => {
      document.removeEventListener('nimi:slot-change', refresh)
      document.removeEventListener('nimi:state-change', refresh)
      document.removeEventListener('nimi:ready', refresh)
    }
  }, [snapshot.runtime.status])

  if (snapshot.runtime.status !== 'connected') {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {zh ? '连接主 PC 后即可选择模型。' : 'Connect to your primary PC to select a model.'}
      </p>
    )
  }

  return (
    <div className="space-y-3">
      <SlotConfigRow
        title={zh ? '写作与对话（文本生成）' : 'Writing & Chat (Text Generation)'}
        description={zh ? '用于写作助手、笔记总结与编辑改写。' : 'Powers the writing assistant, summaries, and inline edits.'}
        state={slotStates.main}
        zh={zh}
        pill={<nimi-model-pill slot-id="main" />}
        onChoose={() => getNimiShell()?.openModelDrawer('main')}
      />
      <SlotConfigRow
        title={zh ? '向量嵌入（知识检索）' : 'Embeddings (Knowledge Search)'}
        description={zh ? '为 Markdown 笔记建立语义检索向量索引。' : 'Indexes Markdown notes for semantic knowledge search.'}
        state={slotStates.embed}
        zh={zh}
        pill={<nimi-model-pill slot-id="embed" />}
        onChoose={() => getNimiShell()?.openModelDrawer('embed')}
      />
      <SlotConfigRow
        title={zh ? '文档重排序' : 'Document Reranking'}
        description={zh ? '按相关性重新排列检索到的知识片段。' : 'Re-ranks retrieved knowledge base results by relevance.'}
        state={slotStates.rerank}
        zh={zh}
        pill={<nimi-model-pill slot-id="rerank" />}
        onChoose={() => getNimiShell()?.openModelDrawer('rerank')}
      />
      <SlotConfigRow
        title={zh ? '语音转写' : 'Speech Transcription'}
        description={zh ? '将录音转换为 Markdown 文本。' : 'Converts voice recordings into Markdown text.'}
        state={slotStates.transcribe}
        zh={zh}
        pill={<nimi-model-pill slot-id="transcribe" />}
        onChoose={() => getNimiShell()?.openModelDrawer('transcribe')}
      />
      <SlotConfigRow
        title={zh ? '语音合成（朗读）' : 'Speech Synthesis (Read Aloud)'}
        description={zh ? '通过合成语音朗读笔记内容。' : 'Reads notes aloud with synthesized speech.'}
        state={slotStates.speech}
        zh={zh}
        pill={<nimi-model-pill slot-id="speech" />}
        onChoose={() => getNimiShell()?.openModelDrawer('speech')}
      />
    </div>
  )
}
