import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { NimiAppScope, NimiAppSession, NimiAppSessionSnapshot } from '@nimiplatform/app-shell'
import { noteDatabaseCommands } from '../src-electron/notes-database'
import { noteWorkspace } from '../src-electron/workspace'
import { fetchEmbeddings } from '../src/lib/ai/embedding'
import { createRelativeMarkdownHref, rankMarkdownFileSuggestions } from '../src/lib/markdown-file-link'
import { createNoteGenChatClient } from '../src/lib/nimi/chat'
import {
  createGuestMarkdownDownloadPayload,
  GUEST_MARKDOWN_DRAFT_STORAGE_KEY,
  loadGuestMarkdownDraft,
  saveGuestMarkdownDraft,
} from '../src/lib/nimi/guest-draft'
import { readNimiModelChoices } from '../src/lib/nimi/model-choices'
import { bindNoteGenSession } from '../src/lib/nimi/session'
import { resolveWebCarrierMode } from '../src/lib/nimi/session-lifecycle'
import {
  abortWorkspaceTasks,
  getWorkspaceTaskEpoch,
  isWorkspaceTaskCurrent,
  registerPrivateAccountResetter,
  registerWorkspaceTaskCanceller,
  resetPrivateAccountState,
} from '../src/lib/nimi/workspace-tasks'

function makeSnapshot(overrides: Partial<NimiAppSessionSnapshot> = {}): NimiAppSessionSnapshot {
  return {
    identity: { status: 'signed-out' },
    runtime: { status: 'disconnected' },
    busy: 'none',
    issue: null,
    pendingRevocation: false,
    revoked: false,
    view: null,
    webView: null,
    ...overrides,
  }
}

function makeScope(viewKey: string, signal = new AbortController().signal, client: unknown = {}): NimiAppScope {
  return {
    viewKey,
    signal,
    features: { modelSettings: true },
    client,
  } as unknown as NimiAppScope
}

test('retaining a Web view stops tasks once and keeps private drafts until the admitted view changes', t => {
  const identity = { status: 'signed-in' as const, user: null, viewKey: 'identity-a', signal: new AbortController().signal }
  const active = (key: string, scope: NimiAppScope) => makeSnapshot({
    identity, runtime: { status: 'connected', scope }, view: { viewKey: key, scope },
  })
  let snapshot = active('web-a', makeScope('connection-1'))
  let publish!: () => void
  let resets = 0
  let aborts = 0
  t.after(registerPrivateAccountResetter(() => { resets++ }))
  t.after(registerWorkspaceTaskCanceller(() => { aborts++ }))
  t.after(bindNoteGenSession({
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { publish = listener; return () => {} },
  } as unknown as NimiAppSession))
  assert.equal(resolveWebCarrierMode(snapshot), 'workspace')
  snapshot = makeSnapshot({ identity, runtime: { status: 'recovering' }, view: { viewKey: 'web-a', scope: null } })
  publish()
  publish()
  assert.equal(resolveWebCarrierMode(snapshot), 'workspace')
  assert.deepEqual([aborts, resets], [1, 0])
  snapshot = active('web-a', makeScope('connection-2'))
  publish()
  assert.deepEqual([aborts, resets], [1, 0])
  snapshot = active('web-b', makeScope('connection-3'))
  publish()
  assert.deepEqual([aborts, resets], [2, 1])
  snapshot = makeSnapshot({ identity, runtime: { status: 'disconnected', reason: 'manual-disconnect' } })
  publish()
  assert.equal(resolveWebCarrierMode(snapshot), 'guest')
  assert.deepEqual([aborts, resets], [3, 2])
  snapshot = makeSnapshot({ runtime: { status: 'disconnected', reason: 'signed-out' }, pendingRevocation: true, revoked: true })
  publish()
  assert.equal(resolveWebCarrierMode(snapshot), 'revoked')
  assert.deepEqual([aborts, resets], [4, 3])
  snapshot = makeSnapshot({ revoked: true, pendingRevocation: false, issue: null })
  publish()
  assert.deepEqual([aborts, resets], [4, 3])
  assert.equal(resolveWebCarrierMode(snapshot), 'revoked')
  snapshot = makeSnapshot({ runtime: { status: 'disconnected', reason: 'signed-out' } })
  publish()
  assert.equal(resolveWebCarrierMode(snapshot), 'guest')
})

test('guest Markdown draft supports preview/download and persists across connect/cancel/disconnect/sign-out without auto-upload', () => {
  const backing = new Map<string, string>()
  const storage = {
    getItem: (key: string) => backing.get(key) ?? null,
    setItem: (key: string, value: string) => { backing.set(key, value) },
  }

  // Initial unedited guest visit returns localized default without writing storage
  const initial = loadGuestMarkdownDraft(storage, 'zh')
  assert.equal(initial.hasEdited, false)
  assert.equal(initial.fileName, '未命名笔记.md')
  assert.equal(backing.size, 0)

  // Guest writes a Markdown draft and downloads it
  const authored = {
    fileName: 'field:report*2026',
    content: '# River Survey\n\n- Observed herons\n- Saved locally',
    hasEdited: true,
  }
  assert.equal(saveGuestMarkdownDraft(storage, authored), true)
  assert.ok(backing.has(GUEST_MARKDOWN_DRAFT_STORAGE_KEY))

  const download = createGuestMarkdownDownloadPayload(authored.fileName, authored.content)
  assert.equal(download.fileName, 'field_report_2026.md')
  assert.equal(download.mimeType, 'text/markdown;charset=utf-8')
  assert.equal(download.content, authored.content)

  // Private account resets (cancel / disconnect / sign-out / revocation) NEVER erase or merge the guest draft
  resetPrivateAccountState('signed-out')
  const restored = loadGuestMarkdownDraft(storage, 'en')
  assert.deepEqual(restored, authored)

  const blank = { fileName: 'untitled.md', content: '', hasEdited: true }
  assert.equal(saveGuestMarkdownDraft(null, blank), false)
  const blocked = { ...storage, setItem: () => { throw new Error('Storage unavailable') } }
  assert.equal(saveGuestMarkdownDraft(blocked, blank), false)
  assert.deepEqual(loadGuestMarkdownDraft(storage, 'en'), authored)
  assert.equal(saveGuestMarkdownDraft(storage, blank), true)
  assert.deepEqual(loadGuestMarkdownDraft(storage, 'en'), blank)
})

test('readNimiModelChoices honors 0.27 slot.ready false during transient disconnect', () => {
  const retainedSlot = { slotId: 'main', posture: 'cloud-configured', modelName: 'Writer', ready: false }
  const shell = { getSlotState: (id: string) => (id === 'main' ? retainedSlot : null) }
  assert.equal(readNimiModelChoices(shell as never).primaryModel, '')
  retainedSlot.ready = true
  assert.equal(readNimiModelChoices(shell as never).primaryModel, 'main')
})

test('switching workspaces and session revocation abort in-flight AI stream and embeddings without backfilling into new notes', async t => {
  let cancelledStream = false
  let embeddingSignals: AbortSignal[] = []
  let cancelledCallbacks = 0
  let resetCallbacks = 0
  const releaseCanceller = registerWorkspaceTaskCanceller(() => { cancelledCallbacks += 1 })
  const releaseResetter = registerPrivateAccountResetter(() => { resetCallbacks += 1 })
  t.after(() => {
    releaseCanceller()
    releaseResetter()
  })

  const scopeController = new AbortController()
  const streamReady = Promise.withResolvers<void>()
  const releaseStream = Promise.withResolvers<void>()
  const unbind = bindNoteGenSession({
    getSnapshot: () => ({
      revoked: false, view: {
        viewKey: 'notes',
        scope: {
          signal: scopeController.signal,
          client: {
            ai: {
              text: {
                streamTurn: async () => ({
                  cancel: async () => { cancelledStream = true },
                  async *[Symbol.asyncIterator]() {
                    yield { type: 'delta', text: 'first-part', traceId: 't1' }
                    streamReady.resolve()
                    await releaseStream.promise
                    yield { type: 'delta', text: 'stale-backfill', traceId: 't1' }
                    yield { type: 'completed', finishReason: 'stop', traceId: 't1' }
                  },
                }),
              },
              scenario: {
                execute: async (_input: unknown, options: { signal: AbortSignal }) => {
                  embeddingSignals.push(options.signal)
                  await new Promise<void>((_, reject) => {
                    options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
                  })
                  return { output: { type: 'text-embed', spaceId: 'stale', vectors: [[1, 0]] } }
                },
              },
            },
          },
        },
      },
    }),
    subscribe: () => () => {},
  } as unknown as NimiAppSession)
  t.after(unbind)

  const epochBeforeSwitch = getWorkspaceTaskEpoch()
  assert.equal(isWorkspaceTaskCurrent(epochBeforeSwitch), true)

  const stream = await createNoteGenChatClient().chat.completions.create({
    model: 'main',
    stream: true,
    messages: [{ role: 'user', content: 'Summarize note A' }],
  })
  const received: string[] = []
  const consume = (async () => {
    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content
      if (delta && isWorkspaceTaskCurrent(epochBeforeSwitch)) received.push(delta)
    }
  })()

  await streamReady.promise
  assert.deepEqual(received, ['first-part'])

  // Trigger workspace switch while AI stream AND embedding are in flight
  const embedPromise = fetchEmbeddings(['chunk from workspace A'])
  abortWorkspaceTasks('workspace-switched')
  assert.equal(isWorkspaceTaskCurrent(epochBeforeSwitch), false)
  releaseStream.resolve()

  await assert.rejects(consume, { name: 'AbortError' })
  await assert.rejects(embedPromise, { name: 'AbortError' })
  assert.equal(cancelledStream, true)
  assert.deepEqual(received, ['first-part'])
  assert.equal(embeddingSignals[0]?.aborted, true)
  assert.equal(cancelledCallbacks, 1)

  // Verify session revocation + private account reset aborts a fresh embedding task and invalidates its epoch permanently
  const epochBeforeRevoke = getWorkspaceTaskEpoch()
  const embedAfterSwitch = fetchEmbeddings(['chunk from account A'])
  scopeController.abort(new DOMException('Session revoked', 'AbortError'))
  resetPrivateAccountState('revoked')
  assert.equal(isWorkspaceTaskCurrent(epochBeforeRevoke), false)
  await assert.rejects(embedAfterSwitch, { name: 'AbortError' })
  assert.equal(embeddingSignals[1]?.aborted, true)
  assert.equal(resetCallbacks, 1)
})

test('Markdown note creation, relative links, reopen persistence, and BM25 lexical index stay consistent with source text', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'notegen-consistency-'))
  const controller = new AbortController()
  const dbCommands = noteDatabaseCommands(root, 'bm25')
  let workspace = noteWorkspace(root)

  const unbind = bindNoteGenSession({
    getSnapshot: () => ({ revoked: false, view: { viewKey: 'notes', scope: { signal: controller.signal } } }),
    subscribe: () => () => {},
  } as unknown as NimiAppSession)

  Reflect.set(globalThis, '__NIMI_ELECTRON_TEST__', {
    invoke: async (command: string, payload: unknown) => {
      const handler = workspace.commands[command] ?? dbCommands[command]
      if (!handler) throw new Error(`Unknown test command: ${command}`)
      return structuredClone(await handler({ payload: structuredClone(payload) } as Parameters<typeof handler>[0]))
    },
  })

  t.after(async () => {
    controller.abort()
    unbind()
    Reflect.deleteProperty(globalThis, '__NIMI_ELECTRON_TEST__')
    await dbCommands['notegen.index.close']({ payload: {} } as never)
    await rm(root, { force: true, recursive: true })
  })

  const { exists, mkdir, readTextFile, writeTextFile } = await import('../src/lib/nimi/workspace-files')
  const { readBM25Catalog, replaceBM25Source, searchDiskBM25 } = await import('../src/lib/bm25-disk')

  // 1. Create folder + linked Markdown notes and verify relative link resolution
  await mkdir('/NoteGen/article/projects')
  const targetHref = createRelativeMarkdownHref('projects/plan.md', 'notes/river.md')
  assert.equal(targetHref, '../notes/river.md')
  const suggestions = rankMarkdownFileSuggestions({
    files: [
      { name: 'river.md', path: 'notes/river.md', relativePath: 'notes/river.md' },
      { name: 'plan.md', path: 'projects/plan.md', relativePath: 'projects/plan.md' },
    ],
    currentFilePath: 'projects/plan.md',
    linkText: 'river',
    targetText: 'river',
  })
  assert.equal(suggestions[0]?.relativePath, 'notes/river.md')
  assert.equal(suggestions[0]?.href, '../notes/river.md')

  await mkdir('/NoteGen/article/notes')
  await writeTextFile('/NoteGen/article/notes/river.md', '# River Survey\nObserved herons near cedar bridge.', { createNew: true })
  await writeTextFile('/NoteGen/article/projects/plan.md', `# Plan\nSee [River](${targetHref})`, { createNew: true })

  // 2. Reopen workspace profile and verify persistence
  workspace = noteWorkspace(root)
  assert.equal(await exists('/NoteGen/article/notes/river.md'), true)
  assert.match(await readTextFile('/NoteGen/article/projects/plan.md'), /\.\.\/notes\/river\.md/)

  // 3. Index in BM25, edit source text, re-index, and verify search matches latest text only
  const wsId = 'test-workspace'
  const initialCatalog = await readBM25Catalog(wsId)
  const v1Text = await readTextFile('/NoteGen/article/notes/river.md')
  assert.equal(
    await replaceBM25Source(wsId, initialCatalog.generation, 'article:notes/river.md', 'sig-1', [v1Text], null),
    true,
  )
  const hitsV1 = await searchDiskBM25(wsId, 'herons', 5)
  assert.equal(hitsV1.length, 1)
  assert.match(hitsV1[0].content, /herons/)

  const updatedText = '# River Survey\nObserved kingfishers near willow bend.'
  await writeTextFile('/NoteGen/article/notes/river.md', updatedText)
  const v2Catalog = await readBM25Catalog(wsId)
  assert.equal(
    await replaceBM25Source(wsId, v2Catalog.generation, 'article:notes/river.md', 'sig-2', [updatedText], 'sig-1'),
    true,
  )
  assert.deepEqual(await searchDiskBM25(wsId, 'herons', 5), [])
  const hitsV2 = await searchDiskBM25(wsId, 'kingfishers', 5)
  assert.equal(hitsV2.length, 1)
  assert.match(hitsV2[0].content, /kingfishers/)
})
