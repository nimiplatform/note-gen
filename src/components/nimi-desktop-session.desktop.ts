import type { NimiAppSession, NimiShellElement } from '@nimiplatform/app-shell'
import { createDesktopNimiAppSession, registerNimiShellElements } from '@nimiplatform/app-shell/runtime'
import { installNimiShellRuntimeBridge } from '@nimiplatform/kit/shell/renderer/bridge'

export function createNoteGenDesktopShellSession(
  appId: string,
  container: HTMLElement,
): { session: NimiAppSession; shell: NimiShellElement } {
  installNimiShellRuntimeBridge()
  const session = createDesktopNimiAppSession()
  registerNimiShellElements()
  const shell = document.createElement('nimi-shell') as NimiShellElement
  shell.setAttribute('app-id', appId)
  shell.setAttribute('surface-tone', 'light')
  shell.attachSession(session, { autoStart: false })
  container.prepend(shell)
  return { session, shell }
}
