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
import {
  INITIAL_SHELL_VIEW_STATE,
  reconcileSnapshotState,
  reduceScopeChange,
  resolveStableViewKey,
  resolveWebCarrierMode,
  REVOCATION_REASON_CODES,
} from '../src/lib/nimi/session-lifecycle'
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

test('resolveStableViewKey keeps Hosted Web webView.viewKey distinct from scope.viewKey/identity.viewKey and handles Desktop webView: null consistently across same-tick state-change', () => {
  // Hosted Web: identity.viewKey='identity-1', scope.viewKey='connection-1', webView.viewKey='web-1-1'
  const webScope1 = makeScope('connection-1')
  const webConnected1 = makeSnapshot({
    identity: { status: 'signed-in', user: { displayName: 'Alice', accountId: 'acc-a' }, viewKey: 'identity-1', signal: webScope1.signal },
    runtime: { status: 'connected', scope: webScope1 },
    webView: { viewKey: 'web-1-1', scope: webScope1 },
  })
  assert.equal(resolveStableViewKey({ detailViewKey: 'web-1-1', snapshot: webConnected1, scope: webScope1 }), 'web-1-1')
  // Even if detailViewKey is null, snapshot.webView.viewKey still wins over scope.viewKey ('connection-1')
  assert.equal(resolveStableViewKey({ detailViewKey: null, snapshot: webConnected1, scope: webScope1 }), 'web-1-1')

  const afterWebScopeChange = reduceScopeChange(INITIAL_SHELL_VIEW_STATE, {
    scope: webScope1,
    viewKey: 'web-1-1',
    retained: false,
    reason: 'connected',
  }, webConnected1)
  assert.deepEqual(afterWebScopeChange, {
    state: { activeViewKey: 'web-1-1', revokedLocked: false, hasAuthenticatedSession: true },
    shouldAbortInFlightTasks: false,
    shouldClearPrivateState: false,
  })

  // Same-tick nimi:state-change must agree on 'web-1-1' with zero spurious clear/abort
  const afterWebSameTickState = reconcileSnapshotState(afterWebScopeChange.state, webConnected1)
  assert.deepEqual(afterWebSameTickState, {
    state: { activeViewKey: 'web-1-1', revokedLocked: false, hasAuthenticatedSession: true },
    shouldAbortInFlightTasks: false,
    shouldClearPrivateState: false,
  })

  // Transient disconnect (retained: true) preserves 'web-1-1' and workspace mode
  const retainedSnapshot = makeSnapshot({
    identity: webConnected1.identity,
    runtime: { status: 'recovering' },
    webView: { viewKey: 'web-1-1', scope: null },
  })
  const afterTransient = reduceScopeChange(afterWebSameTickState.state, {
    scope: null,
    viewKey: 'web-1-1',
    retained: true,
    reason: 'transient-disconnect',
  }, retainedSnapshot)
  assert.deepEqual(afterTransient, {
    state: { activeViewKey: 'web-1-1', revokedLocked: false, hasAuthenticatedSession: true },
    shouldAbortInFlightTasks: true,
    shouldClearPrivateState: false,
  })
  assert.equal(resolveWebCarrierMode(retainedSnapshot, afterTransient.state), 'workspace')

  // Reconnect arrives with a brand new scope.viewKey ('connection-2') under the SAME webView.viewKey ('web-1-1')
  const webScope2 = makeScope('connection-2')
  const webConnected2 = makeSnapshot({
    identity: webConnected1.identity,
    runtime: { status: 'connected', scope: webScope2 },
    webView: { viewKey: 'web-1-1', scope: webScope2 },
  })
  const afterReconnect = reduceScopeChange(afterTransient.state, {
    scope: webScope2,
    viewKey: null,
    retained: true,
    reason: 'connected',
  }, webConnected2)
  assert.deepEqual(afterReconnect, {
    state: { activeViewKey: 'web-1-1', revokedLocked: false, hasAuthenticatedSession: true },
    shouldAbortInFlightTasks: false,
    shouldClearPrivateState: false,
  })
  const afterReconnectState = reconcileSnapshotState(afterReconnect.state, webConnected2)
  assert.equal(afterReconnectState.state.activeViewKey, 'web-1-1')
  assert.equal(afterReconnectState.shouldClearPrivateState, false)

  // Desktop (webView === null): scope.viewKey ('connection-1') is consistent across scope-change + same-tick state-change
  const desktopScope = makeScope('connection-1')
  const desktopConnected = makeSnapshot({
    identity: { status: 'signed-in', user: { displayName: 'Alice', accountId: 'acc-a' }, viewKey: 'identity-1', signal: desktopScope.signal },
    runtime: { status: 'connected', scope: desktopScope },
    webView: null,
  })
  assert.equal(resolveStableViewKey({ detailViewKey: 'connection-1', snapshot: desktopConnected, scope: desktopScope }), 'connection-1')
  assert.equal(resolveStableViewKey({ snapshot: desktopConnected }), 'connection-1')

  const afterDesktopScope = reduceScopeChange(INITIAL_SHELL_VIEW_STATE, {
    scope: desktopScope,
    viewKey: 'connection-1',
    retained: false,
    reason: 'connected',
  }, desktopConnected)
  assert.deepEqual(afterDesktopScope, {
    state: { activeViewKey: 'connection-1', revokedLocked: false, hasAuthenticatedSession: true },
    shouldAbortInFlightTasks: false,
    shouldClearPrivateState: false,
  })
  const afterDesktopState = reconcileSnapshotState(afterDesktopScope.state, desktopConnected)
  assert.deepEqual(afterDesktopState, {
    state: { activeViewKey: 'connection-1', revokedLocked: false, hasAuthenticatedSession: true },
    shouldAbortInFlightTasks: false,
    shouldClearPrivateState: false,
  })

  // Cross-account viewKey switch clears old private state before activating new view
  const webScopeB = makeScope('connection-3')
  const webConnectedB = makeSnapshot({
    identity: { status: 'signed-in', user: { displayName: 'Bob', accountId: 'acc-b' }, viewKey: 'identity-2', signal: webScopeB.signal },
    runtime: { status: 'connected', scope: webScopeB },
    webView: { viewKey: 'web-2-3', scope: webScopeB },
  })
  const switched = reduceScopeChange(afterReconnectState.state, {
    scope: webScopeB,
    viewKey: 'web-2-3',
    retained: false,
    reason: 'connected',
  }, webConnectedB)
  assert.deepEqual(switched, {
    state: { activeViewKey: 'web-2-3', revokedLocked: false, hasAuthenticatedSession: true },
    shouldAbortInFlightTasks: true,
    shouldClearPrivateState: true,
  })
})

test('nimi:state-change checks pendingRevocation & revocation reason codes FIRST and handles state-change-only explicit signed-out after revoked or manual-disconnect', () => {
  const guestSnapshot = makeSnapshot({ identity: { status: 'signed-out' }, runtime: { status: 'disconnected' } })
  assert.equal(resolveWebCarrierMode(guestSnapshot, INITIAL_SHELL_VIEW_STATE), 'guest')

  const scopeA = makeScope('connection-1')
  const connectedState = reduceScopeChange(INITIAL_SHELL_VIEW_STATE, {
    scope: scopeA,
    viewKey: 'web-1-1',
    retained: false,
    reason: 'connected',
  }).state

  // 1. Revocation locks and clears private state immediately
  const revoked = reduceScopeChange(connectedState, {
    scope: null,
    viewKey: null,
    retained: false,
    reason: 'revoked',
  })
  assert.deepEqual(revoked, {
    state: { activeViewKey: null, revokedLocked: true, hasAuthenticatedSession: false },
    shouldAbortInFlightTasks: true,
    shouldClearPrivateState: true,
  })
  assert.equal(resolveWebCarrierMode(guestSnapshot, revoked.state), 'revoked')

  // Same-tick state-change while pendingRevocation is already latched must NOT double-trigger
  const pendingRevocationSnap = makeSnapshot({
    identity: { status: 'signed-out' },
    runtime: { status: 'disconnected', reason: 'signed-out' },
    pendingRevocation: true,
  })
  const failedSignOutStillLocked = reconcileSnapshotState(revoked.state, pendingRevocationSnap)
  assert.equal(failedSignOutStillLocked.state.revokedLocked, true)
  assert.equal(failedSignOutStillLocked.shouldAbortInFlightTasks, false)
  assert.equal(failedSignOutStillLocked.shouldClearPrivateState, false)
  assert.equal(resolveWebCarrierMode(pendingRevocationSnap, failedSignOutStillLocked.state), 'revoked')

  // Even from an unlocked connected state, pendingRevocation MUST beat runtime.reason === 'signed-out'
  const failedSignOutFromConnected = reconcileSnapshotState(connectedState, pendingRevocationSnap)
  assert.deepEqual(failedSignOutFromConnected, {
    state: { activeViewKey: null, revokedLocked: true, hasAuthenticatedSession: false },
    shouldAbortInFlightTasks: true,
    shouldClearPrivateState: true,
  })

  // Every official 0.27 revocation reason code locks immediately even when identity is still signed-in
  for (const reasonCode of REVOCATION_REASON_CODES) {
    const issueSnap = makeSnapshot({
      identity: { status: 'signed-in', user: { displayName: 'Alice', accountId: 'acc-a' }, viewKey: 'identity-1', signal: scopeA.signal },
      runtime: { status: 'unavailable' },
      issue: { area: 'runtime', message: 'Revoked', reasonCode },
    })
    const result = reconcileSnapshotState(connectedState, issueSnap)
    assert.deepEqual(result, {
      state: { activeViewKey: null, revokedLocked: true, hasAuthenticatedSession: false },
      shouldAbortInFlightTasks: true,
      shouldClearPrivateState: true,
    })
    assert.equal(resolveWebCarrierMode(issueSnap, result.state), 'revoked')
  }

  // 2. nimi:state-change-only explicit signed-out AFTER revoked clears revocation latch & private caches
  const explicitSignedOutSnap = makeSnapshot({
    identity: { status: 'signed-out' },
    runtime: { status: 'disconnected', reason: 'signed-out' },
    pendingRevocation: false,
    issue: null,
  })
  const afterRevokedSignOut = reconcileSnapshotState(revoked.state, explicitSignedOutSnap)
  assert.deepEqual(afterRevokedSignOut, {
    state: { activeViewKey: null, revokedLocked: false, hasAuthenticatedSession: false },
    shouldAbortInFlightTasks: true,
    shouldClearPrivateState: true,
  })
  assert.equal(resolveWebCarrierMode(explicitSignedOutSnap, afterRevokedSignOut.state), 'guest')

  // Idempotent on repeat signed-out snapshot
  const repeatSignOut = reconcileSnapshotState(afterRevokedSignOut.state, explicitSignedOutSnap)
  assert.equal(repeatSignOut.shouldClearPrivateState, false)
  assert.equal(repeatSignOut.shouldAbortInFlightTasks, false)

  // 3. nimi:state-change-only explicit signed-out AFTER manual-disconnect still clears private caches
  const manualDisconnectedSnap = makeSnapshot({
    identity: { status: 'signed-in', user: { displayName: 'Alice', accountId: 'acc-a' }, viewKey: 'identity-1', signal: scopeA.signal },
    runtime: { status: 'disconnected', reason: 'manual-disconnect' },
    webView: null,
  })
  const afterManualDisconnect = reduceScopeChange(connectedState, {
    scope: null,
    viewKey: null,
    retained: false,
    reason: 'manual-disconnect',
  }, manualDisconnectedSnap)
  assert.deepEqual(afterManualDisconnect, {
    state: { activeViewKey: null, revokedLocked: false, hasAuthenticatedSession: true },
    shouldAbortInFlightTasks: true,
    shouldClearPrivateState: true,
  })
  assert.equal(resolveWebCarrierMode(manualDisconnectedSnap, afterManualDisconnect.state), 'guest')

  const signOutAfterManualDisconnect = reconcileSnapshotState(afterManualDisconnect.state, explicitSignedOutSnap)
  assert.deepEqual(signOutAfterManualDisconnect, {
    state: { activeViewKey: null, revokedLocked: false, hasAuthenticatedSession: false },
    shouldAbortInFlightTasks: true,
    shouldClearPrivateState: true,
  })

  // 4. Unexpected signed-out (without runtime.reason === 'signed-out') after authenticated session locks revocation
  const unexpectedSignOut = reconcileSnapshotState(afterManualDisconnect.state, guestSnapshot)
  assert.deepEqual(unexpectedSignOut, {
    state: { activeViewKey: null, revokedLocked: true, hasAuthenticatedSession: false },
    shouldAbortInFlightTasks: true,
    shouldClearPrivateState: true,
  })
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
  saveGuestMarkdownDraft(storage, authored)
  assert.ok(backing.has(GUEST_MARKDOWN_DRAFT_STORAGE_KEY))

  const download = createGuestMarkdownDownloadPayload(authored.fileName, authored.content)
  assert.equal(download.fileName, 'field_report_2026.md')
  assert.equal(download.mimeType, 'text/markdown;charset=utf-8')
  assert.equal(download.content, authored.content)

  // Private account resets (cancel / disconnect / sign-out / revocation) NEVER erase or merge the guest draft
  resetPrivateAccountState('signed-out')
  const restored = loadGuestMarkdownDraft(storage, 'en')
  assert.deepEqual(restored, authored)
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
      runtime: {
        status: 'connected',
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
    getSnapshot: () => ({ runtime: { status: 'connected', scope: { signal: controller.signal } } }),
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
