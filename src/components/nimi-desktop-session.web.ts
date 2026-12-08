import type { NimiAppSession, NimiShellElement } from '@nimiplatform/app-shell'

export function createNoteGenDesktopShellSession(): { session: NimiAppSession; shell: NimiShellElement } {
  throw new Error('Desktop Nimi App Shell runtime is unavailable in Hosted Web builds.')
}
