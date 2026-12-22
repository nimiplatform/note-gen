import type {
  NimiAppScope,
  NimiAppSessionSnapshot,
  NimiScopeChangeReason,
} from '@nimiplatform/app-shell'

export const REVOCATION_REASON_CODES: ReadonlySet<string> = new Set([
  'RUNTIME_CLIENT_SOURCE_PAUSED',
  'RUNTIME_CLIENT_NOT_ADMITTED',
  'SOURCE_NOT_ALLOWED',
  'RUNTIME_CLIENT_CONTEXT_INVALID',
  'PRIMARY_RUNTIME_BINDING_CHANGED',
  'RUNTIME_CLIENT_SOURCE_CHANGED',
])

export interface NoteGenShellViewState {
  readonly activeViewKey: string | null
  readonly revokedLocked: boolean
  readonly hasAuthenticatedSession: boolean
}

export interface NoteGenScopeChangeDetail {
  readonly scope: NimiAppScope | null
  readonly viewKey: string | null
  readonly retained: boolean
  readonly reason: NimiScopeChangeReason
}

export interface NoteGenScopeTransitionResult {
  readonly state: NoteGenShellViewState
  readonly shouldAbortInFlightTasks: boolean
  readonly shouldClearPrivateState: boolean
}

export type NoteGenWebCarrierMode = 'workspace' | 'guest' | 'checking' | 'revoked'

export const INITIAL_SHELL_VIEW_STATE: NoteGenShellViewState = Object.freeze({
  activeViewKey: null,
  revokedLocked: false,
  hasAuthenticatedSession: false,
})

export function isRevocationSnapshot(snapshot: NimiAppSessionSnapshot): boolean {
  return Boolean(
    snapshot.pendingRevocation
    || REVOCATION_REASON_CODES.has(snapshot.issue?.reasonCode ?? ''),
  )
}

export function resolveStableViewKey(input: {
  readonly detailViewKey?: string | null
  readonly snapshot?: NimiAppSessionSnapshot | null
  readonly scope?: NimiAppScope | null
}): string | null {
  const runtimeScope = input.scope
    ?? (input.snapshot?.runtime.status === 'connected'
      ? input.snapshot.runtime.scope
      : input.snapshot?.webView?.scope ?? null)
  return input.detailViewKey
    ?? input.snapshot?.webView?.viewKey
    ?? runtimeScope?.viewKey
    ?? null
}

export function reduceScopeChange(
  current: NoteGenShellViewState,
  detail: NoteGenScopeChangeDetail,
  snapshot?: NimiAppSessionSnapshot | null,
): NoteGenScopeTransitionResult {
  switch (detail.reason) {
    case 'connected': {
      if (snapshot && isRevocationSnapshot(snapshot)) {
        return {
          state: {
            activeViewKey: null,
            revokedLocked: true,
            hasAuthenticatedSession: false,
          },
          shouldAbortInFlightTasks: true,
          shouldClearPrivateState: true,
        }
      }
      const nextViewKey = resolveStableViewKey({
        detailViewKey: detail.viewKey,
        snapshot,
        scope: detail.scope,
      })
      const viewKeyChanged = current.activeViewKey !== null
        && nextViewKey !== null
        && current.activeViewKey !== nextViewKey
      return {
        state: {
          activeViewKey: nextViewKey,
          revokedLocked: false,
          hasAuthenticatedSession: true,
        },
        shouldAbortInFlightTasks: viewKeyChanged,
        shouldClearPrivateState: viewKeyChanged,
      }
    }

    case 'transient-disconnect': {
      if (snapshot && isRevocationSnapshot(snapshot)) {
        return {
          state: {
            activeViewKey: null,
            revokedLocked: true,
            hasAuthenticatedSession: false,
          },
          shouldAbortInFlightTasks: true,
          shouldClearPrivateState: true,
        }
      }
      if (detail.retained) {
        const retainedViewKey = resolveStableViewKey({
          detailViewKey: detail.viewKey,
          snapshot,
        }) ?? current.activeViewKey
        return {
          state: {
            activeViewKey: retainedViewKey,
            revokedLocked: current.revokedLocked,
            hasAuthenticatedSession: current.hasAuthenticatedSession || retainedViewKey !== null,
          },
          shouldAbortInFlightTasks: true,
          shouldClearPrivateState: false,
        }
      }
      return {
        state: {
          activeViewKey: null,
          revokedLocked: current.revokedLocked,
          hasAuthenticatedSession: snapshot
            ? snapshot.identity.status === 'signed-in'
            : current.hasAuthenticatedSession,
        },
        shouldAbortInFlightTasks: true,
        shouldClearPrivateState: current.activeViewKey !== null,
      }
    }

    case 'revoked':
      return {
        state: {
          activeViewKey: null,
          revokedLocked: true,
          hasAuthenticatedSession: false,
        },
        shouldAbortInFlightTasks: true,
        shouldClearPrivateState: true,
      }

    case 'signed-out': {
      const stillRevoked = Boolean(snapshot && isRevocationSnapshot(snapshot))
      // Explicit sign-out clears revocation lock (unless server revocation is still pending)
      // and discards all private account state.
      return {
        state: {
          activeViewKey: null,
          revokedLocked: stillRevoked,
          hasAuthenticatedSession: false,
        },
        shouldAbortInFlightTasks: true,
        shouldClearPrivateState: true,
      }
    }

    case 'manual-disconnect': {
      const stillRevoked = Boolean(snapshot && isRevocationSnapshot(snapshot))
      return {
        state: {
          activeViewKey: null,
          revokedLocked: stillRevoked,
          hasAuthenticatedSession: !stillRevoked && (
            snapshot
              ? snapshot.identity.status === 'signed-in'
              : current.hasAuthenticatedSession
          ),
        },
        shouldAbortInFlightTasks: true,
        shouldClearPrivateState: current.activeViewKey !== null || stillRevoked,
      }
    }

    case 'session-changed': {
      if (snapshot && isRevocationSnapshot(snapshot)) {
        return {
          state: {
            activeViewKey: null,
            revokedLocked: true,
            hasAuthenticatedSession: false,
          },
          shouldAbortInFlightTasks: true,
          shouldClearPrivateState: true,
        }
      }
      const nextViewKey = resolveStableViewKey({
        detailViewKey: detail.viewKey,
        snapshot,
      })
      const retainedSameView = detail.retained
        && nextViewKey !== null
        && nextViewKey === current.activeViewKey
      return {
        state: {
          activeViewKey: retainedSameView ? nextViewKey : null,
          revokedLocked: false,
          hasAuthenticatedSession: retainedSameView
            || Boolean(snapshot && snapshot.identity.status === 'signed-in'),
        },
        shouldAbortInFlightTasks: true,
        shouldClearPrivateState: !retainedSameView,
      }
    }
  }
}

export function reconcileSnapshotState(
  current: NoteGenShellViewState,
  snapshot: NimiAppSessionSnapshot,
): NoteGenScopeTransitionResult {
  // 1. Always check pendingRevocation and revocation reason codes FIRST,
  // before explicit signed-out or signed-in transitions.
  if (isRevocationSnapshot(snapshot)) {
    const needsTransition = current.activeViewKey !== null
      || !current.revokedLocked
      || current.hasAuthenticatedSession
    return {
      state: {
        activeViewKey: null,
        revokedLocked: true,
        hasAuthenticatedSession: false,
      },
      shouldAbortInFlightTasks: needsTransition,
      shouldClearPrivateState: needsTransition,
    }
  }

  // 2. Explicit signed-out (including nimi:state-change-only after manual-disconnect or revoked)
  // clears the revocation latch and purges any remaining private caches.
  if (snapshot.runtime.status === 'disconnected' && snapshot.runtime.reason === 'signed-out') {
    const hadState = current.activeViewKey !== null
      || current.revokedLocked
      || current.hasAuthenticatedSession
    return {
      state: {
        activeViewKey: null,
        revokedLocked: false,
        hasAuthenticatedSession: false,
      },
      shouldAbortInFlightTasks: hadState,
      shouldClearPrivateState: hadState,
    }
  }

  // 3. Authenticated identity: resolve unified viewKey (Hosted Web webView.viewKey or Desktop scope.viewKey).
  if (snapshot.identity.status === 'signed-in') {
    if (snapshot.runtime.status === 'disconnected' && snapshot.runtime.reason === 'manual-disconnect') {
      const hadView = current.activeViewKey !== null
      return {
        state: {
          activeViewKey: null,
          revokedLocked: false,
          hasAuthenticatedSession: true,
        },
        shouldAbortInFlightTasks: hadView,
        shouldClearPrivateState: hadView,
      }
    }
    const snapshotViewKey = resolveStableViewKey({ snapshot })
    if (snapshotViewKey !== null) {
      const viewKeyChanged = current.activeViewKey !== null && current.activeViewKey !== snapshotViewKey
      return {
        state: {
          activeViewKey: snapshotViewKey,
          revokedLocked: false,
          hasAuthenticatedSession: true,
        },
        shouldAbortInFlightTasks: viewKeyChanged,
        shouldClearPrivateState: viewKeyChanged,
      }
    }
    const hadView = current.activeViewKey !== null
    return {
      state: {
        activeViewKey: null,
        revokedLocked: current.revokedLocked,
        hasAuthenticatedSession: true,
      },
      shouldAbortInFlightTasks: hadView,
      shouldClearPrivateState: hadView,
    }
  }

  // 4. Signed-out without explicit runtime.reason === 'signed-out', or unavailable identity.
  if (snapshot.identity.status === 'signed-out' || snapshot.identity.status === 'unavailable') {
    const unexpectedLoss = snapshot.identity.status === 'signed-out'
      && (current.activeViewKey !== null || current.hasAuthenticatedSession)
    const hadState = current.activeViewKey !== null || current.hasAuthenticatedSession
    return {
      state: {
        activeViewKey: null,
        revokedLocked: current.revokedLocked || unexpectedLoss,
        hasAuthenticatedSession: false,
      },
      shouldAbortInFlightTasks: hadState,
      shouldClearPrivateState: hadState,
    }
  }

  return {
    state: current,
    shouldAbortInFlightTasks: false,
    shouldClearPrivateState: false,
  }
}

export function resolveWebCarrierMode(
  snapshot: NimiAppSessionSnapshot,
  viewState: NoteGenShellViewState,
): NoteGenWebCarrierMode {
  if (viewState.revokedLocked || isRevocationSnapshot(snapshot)) {
    return 'revoked'
  }
  if (snapshot.identity.status === 'signed-in' && viewState.activeViewKey) {
    return 'workspace'
  }
  if (snapshot.identity.status === 'checking') {
    return 'checking'
  }
  return 'guest'
}
