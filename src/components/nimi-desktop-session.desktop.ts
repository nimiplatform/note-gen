import type { NimiAppSession, NimiShellElement } from '@nimiplatform/app-shell'
import { createDesktopNimiAppSession, registerNimiShellElements } from '@nimiplatform/app-shell/runtime'
import { installNimiShellRuntimeBridge, subscribeNimiAppChromeCommands } from '@nimiplatform/kit/shell/renderer/bridge'

export function createNoteGenDesktopShellSession(
  appId: string,
  container: HTMLElement,
  signal: AbortSignal,
): { session: NimiAppSession; shell: NimiShellElement } {
  installNimiShellRuntimeBridge()
  const session = createDesktopNimiAppSession()
  registerNimiShellElements()
  const shell = document.createElement('nimi-shell') as NimiShellElement
  shell.setAttribute('app-id', appId)
  void subscribeNimiAppChromeCommands(({ commandId }) => {
    if (!signal.aborted && commandId === 'app.nimi-account') shell.openCenter({ section: 'account' })
  }).then(stop => {
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
  }).catch(error => console.error('Could not attach the Nimi account menu', error))
  shell.attachSession(session, { autoStart: false })
  container.prepend(shell)
  return { session, shell }
}
