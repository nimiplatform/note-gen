import type { NimiAppScope, NimiAppSession } from '@nimiplatform/kit/core/app-session'

let current: NimiAppSession | undefined

export function getNoteGenSession(): NimiAppSession {
  if (!current) throw new Error('Open NoteGen in Nimi Home or sign in on its registered Web origin.')
  return current
}

export function requireNoteGenScope(): NimiAppScope {
  const runtime = getNoteGenSession().getSnapshot().runtime
  if (runtime.status !== 'connected') throw new Error('Connect to your primary PC to continue.')
  runtime.scope.signal.throwIfAborted()
  return runtime.scope
}

export function bindNoteGenSession(session: NimiAppSession) {
  current = session
  return () => {
    if (current === session) current = undefined
    session.dispose()
  }
}
