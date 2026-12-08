import { useSyncExternalStore } from 'react'
import {
  getNimiShell,
  type NimiAppScope,
  type NimiAppSession,
  type NimiAppSessionSnapshot,
} from '@nimiplatform/app-shell'

const EMPTY_SNAPSHOT: NimiAppSessionSnapshot = Object.freeze({
  identity: { status: 'signed-out' as const },
  runtime: { status: 'disconnected' as const },
  busy: 'none' as const,
  issue: null,
  pendingRevocation: false,
  webView: null,
})

let current: NimiAppSession | undefined
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

export function getNoteGenSession(): NimiAppSession {
  const active = current ?? getNimiShell()?.session ?? undefined
  if (!active) throw new Error('Open NoteGen in Nimi Home or sign in on its registered Web origin.')
  return active
}

export function getNoteGenSnapshot(): NimiAppSessionSnapshot {
  const active = current ?? getNimiShell()?.session ?? undefined
  return active?.getSnapshot() ?? getNimiShell()?.snapshot ?? EMPTY_SNAPSHOT
}

export function hasNoteGenRuntime(): boolean {
  return getNoteGenSnapshot().runtime.status === 'connected'
}

export function requireNoteGenScope(): NimiAppScope {
  const runtime = getNoteGenSession().getSnapshot().runtime
  if (runtime.status !== 'connected') throw new Error('Connect to your primary PC to continue.')
  runtime.scope.signal.throwIfAborted()
  return runtime.scope
}

export function bindNoteGenSession(session: NimiAppSession, options?: { disposeOnUnbind?: boolean }) {
  current = session
  notify()
  const unsubscribe = session.subscribe(notify)
  return () => {
    unsubscribe()
    if (current === session) {
      current = undefined
      notify()
    }
    if (options?.disposeOnUnbind) {
      session.dispose()
    }
  }
}

export function subscribeNoteGenSession(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useNoteGenSessionSnapshot(): NimiAppSessionSnapshot {
  return useSyncExternalStore(
    subscribeNoteGenSession,
    getNoteGenSnapshot,
    () => EMPTY_SNAPSHOT,
  )
}
