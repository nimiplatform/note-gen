import type { NimiAppSessionSnapshot } from '@nimiplatform/app-shell'
import { abortWorkspaceTasks, resetPrivateAccountState } from './workspace-tasks'

export function reconcileSnapshotState(previous: NimiAppSessionSnapshot, next: NimiAppSessionSnapshot) {
  const lostView = previous.view !== null && previous.view.viewKey !== next.view?.viewKey
  const lostIdentity = previous.identity.status === 'signed-in' && (
    next.identity.status !== 'signed-in' || previous.identity.viewKey !== next.identity.viewKey
  )
  if ((next.revoked && !previous.revoked) || lostView || lostIdentity) {
    resetPrivateAccountState('session-changed')
  } else if (previous.view?.scope && previous.view.scope !== next.view?.scope) {
    abortWorkspaceTasks('connection-changed')
  }
}

export function resolveWebCarrierMode(snapshot: NimiAppSessionSnapshot) {
  if (snapshot.revoked) return 'revoked'
  if (snapshot.view) return 'workspace'
  if (snapshot.identity.status === 'checking') return 'checking'
  return 'guest'
}
