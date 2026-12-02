import { randomUUID } from 'node:crypto'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { NimiElectronCommandHandler } from '@nimiplatform/kit/shell/electron/main'

export function appLockCommands(profile: string): Record<string, NimiElectronCommandHandler> {
  const file = path.join(profile, 'app-lock.json')
  return {
    'notegen.lock.read': async () => {
      try { return JSON.parse(await readFile(file, 'utf8')) }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { credential: null, rememberUntil: null }
        throw error
      }
    },
    'notegen.lock.write': async ({ payload }) => {
      const { credential, rememberUntil } = payload
      if (credential !== null && (typeof credential !== 'object' || Array.isArray(credential) || !credential ||
        !('version' in credential) || credential.version !== 1 || !('salt' in credential) || typeof credential.salt !== 'string' || !/^[0-9a-f]{32}$/.test(credential.salt) ||
        !('hash' in credential) || typeof credential.hash !== 'string' || !/^[0-9a-f]{64}$/.test(credential.hash))) throw new Error('Invalid app lock credential.')
      if (rememberUntil !== null && (typeof rememberUntil !== 'number' || !Number.isSafeInteger(rememberUntil))) throw new Error('Invalid lock duration.')
      const temporary = file + '.' + randomUUID()
      try {
        await writeFile(temporary, JSON.stringify({ credential, rememberUntil }), { flag: 'wx', mode: 0o600 })
        await rename(temporary, file)
      } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error }) }
      return { saved: true }
    },
  }
}
