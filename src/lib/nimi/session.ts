import { useSyncExternalStore } from 'react'
import { reconcileSnapshotState } from './session-lifecycle'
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
  revoked: false,
  view: null,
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
  const { revoked, view } = getNoteGenSnapshot()
  return !revoked && Boolean(view?.scope && !view.scope.signal.aborted)
}

export function requireNoteGenScope(): NimiAppScope {
  const { revoked, view } = getNoteGenSession().getSnapshot()
  if (revoked || !view?.scope) throw new Error('Connect to your primary PC to continue.')
  view.scope.signal.throwIfAborted()
  return view.scope
}

export function bindNoteGenSession(session: NimiAppSession, options?: { disposeOnUnbind?: boolean }) {
  current = session
  notify()
  let previous = session.getSnapshot()
  const unsubscribe = session.subscribe(() => {
    const next = session.getSnapshot()
    const before = previous
    previous = next
    reconcileSnapshotState(before, next)
    notify()
  })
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
