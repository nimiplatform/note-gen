import emitter from '@/lib/emitter'
import { agentSessionManager } from '@/lib/agent/agent-session-manager'
import { stopCurrentAudio } from '@/lib/audio'
import { invalidateKnowledgeLexicalCache } from '@/lib/knowledge-lexical-cache'
import { readNimiModelChoices } from '@/lib/nimi/model-choices'
import {
  registerPrivateAccountResetter,
  registerWorkspaceTaskCanceller,
} from '@/lib/nimi/workspace-tasks'
import useArticleStore from '@/stores/article'
import useChatStore from '@/stores/chat'
import useMarkStore from '@/stores/mark'
import useMemoriesStore from '@/stores/memories'
import useRecordingStore from '@/stores/recording'
import useSettingStore from '@/stores/setting'
import useTagStore from '@/stores/tag'
import useVectorStore from '@/stores/vector'

let registered = false

export function ensureNoteGenLifecycleHandlersRegistered(): void {
  if (registered) return
  registered = true

  registerWorkspaceTaskCanceller(() => {
    agentSessionManager.abortAll()
    emitter.emit('abort-ai-streaming')
    stopCurrentAudio()
    useRecordingStore.getState().cancelRecording()
    useArticleStore.getState().cancelVectorCalculation()
    invalidateKnowledgeLexicalCache()
    void import('@/lib/wiki/queue')
      .then(({ stopWikiQueue }) => stopWikiQueue())
      .catch(() => undefined)
  })

  registerPrivateAccountResetter(() => {
    agentSessionManager.disposeAll()
    stopCurrentAudio()
    useRecordingStore.getState().cancelRecording()
    useArticleStore.getState().cancelVectorCalculation()
    useArticleStore.setState({
      fileTree: [],
      openTabs: [],
      activeTabId: '',
      activeFilePath: '',
      currentArticle: '',
      allArticle: [],
      vectorIndexedFiles: new Map(),
      isVectorCalculating: false,
      aiGeneratingFilePath: null,
      aiTerminateFn: null,
      loading: false,
    })
    useChatStore.getState().resetAgentState()
    useChatStore.getState().clearMcpToolCalls()
    useChatStore.setState({
      chats: [],
      conversations: [],
      currentConversationId: null,
      loading: false,
      pendingQuote: null,
      editorSelectionQuote: null,
      agentAutoApproveConversationId: null,
      agentAutoApproveRuntimeScriptKey: null,
    })
    useMarkStore.setState({
      marks: [],
      allMarks: [],
      queues: [],
      selectedMarkIds: new Set(),
      visibleMarkIds: [],
      activeMarkId: null,
      highlightedMarkId: null,
      pendingScrollMarkId: null,
    })
    useTagStore.setState({
      tags: [],
      currentTag: undefined,
    })
    useMemoriesStore.setState({
      memories: [],
      loading: false,
      stats: null,
      policy: null,
    })
    useVectorStore.setState({
      isProcessing: false,
      hasEmbeddingModel: false,
      hasRerankModel: false,
      documentCount: 0,
      indexStats: {
        documentCount: 0,
        chunkCount: 0,
        bm25DocumentCount: 0,
        bm25ChunkCount: 0,
        lastUpdatedAt: null,
      },
    })
    useSettingStore.setState(readNimiModelChoices(null))
  })
}
