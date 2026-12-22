let workspaceTaskEpoch = 0
let workspaceTaskController = new AbortController()

const taskCancellers = new Set<(reason: string) => void>()
const privateAccountResetters = new Set<() => void>()

export function getWorkspaceTaskEpoch(): number {
  return workspaceTaskEpoch
}

export function isWorkspaceTaskCurrent(epoch: number): boolean {
  return epoch === workspaceTaskEpoch
}

export function getWorkspaceTaskSignal(): AbortSignal {
  return workspaceTaskController.signal
}

export function createWorkspaceTaskSignal(
  ...parentSignals: Array<AbortSignal | undefined>
): AbortSignal {
  const signals: AbortSignal[] = [workspaceTaskController.signal]
  for (const signal of parentSignals) {
    if (signal && !signals.includes(signal)) signals.push(signal)
  }
  return signals.length === 1 ? signals[0] : AbortSignal.any(signals)
}

export function registerWorkspaceTaskCanceller(
  canceller: (reason: string) => void,
): () => void {
  taskCancellers.add(canceller)
  return () => {
    taskCancellers.delete(canceller)
  }
}

export function registerPrivateAccountResetter(resetter: () => void): () => void {
  privateAccountResetters.add(resetter)
  return () => {
    privateAccountResetters.delete(resetter)
  }
}

export function isAbortError(error: unknown): boolean {
  if (!error) return false
  if (error instanceof DOMException && error.name === 'AbortError') return true
  if (typeof error === 'object' && 'name' in error && (error as { name?: unknown }).name === 'AbortError') {
    return true
  }
  if (error instanceof Error && (error.message === 'Request was aborted.' || error.message === 'WIKI_CONTEXT_CHANGED')) {
    return true
  }
  return false
}

export function abortWorkspaceTasks(reason = 'workspace-switched'): number {
  const previous = workspaceTaskController
  workspaceTaskEpoch += 1
  workspaceTaskController = new AbortController()
  previous.abort(new DOMException(`NoteGen task cancelled: ${reason}`, 'AbortError'))

  for (const cancel of taskCancellers) {
    try {
      cancel(reason)
    } catch (error) {
      console.error('Failed to cancel workspace task:', error)
    }
  }
  return workspaceTaskEpoch
}

export function resetPrivateAccountState(reason = 'session-ended'): void {
  abortWorkspaceTasks(reason)
  for (const reset of privateAccountResetters) {
    try {
      reset()
    } catch (error) {
      console.error('Failed to reset account-private state:', error)
    }
  }
}
