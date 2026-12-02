import { invokeShell } from '@nimiplatform/kit/shell/renderer/bridge'
import type { QueryResult } from '@tauri-apps/plugin-sql'

export class NoteDatabase {
  constructor(private readonly prefix: 'notegen.database.' | 'notegen.index.' = 'notegen.database.') {}
  execute(query: string, values?: unknown[]): Promise<QueryResult> {
    return invokeShell(this.prefix + 'write', { sql: query, values: values ?? [] })
  }
  select<T>(query: string, values?: unknown[]): Promise<T> {
    return invokeShell<T>(this.prefix + 'select', { sql: query, values: values ?? [] })
  }
  close(): Promise<boolean> { return invokeShell(this.prefix + 'close', {}) }
}
