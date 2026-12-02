import { DatabaseSync, constants, type SQLInputValue } from 'node:sqlite'
import path from 'node:path'
import { vectorCommands, lexicalCommands } from './knowledge-index.js'
import { mkdirSync } from 'node:fs'
import type { NimiElectronCommandHandler } from '@nimiplatform/kit/shell/electron/main'

type Statement = { sql: string; values?: unknown[]; expectedRows?: number }

function sqlValue(value: unknown): SQLInputValue {
  if (value === undefined) return null
  if (typeof value === 'boolean') return Number(value)
  if (typeof value === 'string' || typeof value === 'number' || value === null) return value
  throw new Error('Invalid NoteGen database parameter.')
}

// This connection belongs to the desktop renderer. The Web integration exposes note operations separately.
export function noteDatabaseCommands(profile: string, name: 'note' | 'bm25' = 'note'): Record<string, NimiElectronCommandHandler> {
  let connection: DatabaseSync | undefined
  function db() {
    if (!connection) {
      if (name === 'note') for (const media of ['screenshot', 'image', 'recordings']) mkdirSync(path.join(profile, media), { recursive: true })
      connection = new DatabaseSync(path.join(profile, name + '.db'), { allowExtension: false })
      connection.exec('PRAGMA journal_mode=WAL')
      connection.setAuthorizer((action, first, second) => {
        if (action === constants.SQLITE_ATTACH || action === constants.SQLITE_DETACH) return constants.SQLITE_DENY
        if (action === constants.SQLITE_PRAGMA && !['table_info', 'index_list', 'index_info', 'incremental_vacuum', 'auto_vacuum', 'user_version', 'foreign_keys'].includes((first ?? '').toLowerCase())) return constants.SQLITE_DENY
        if (action === constants.SQLITE_FUNCTION && ['load_extension','readfile','writefile'].includes((second ?? '').toLowerCase())) return constants.SQLITE_DENY
        return constants.SQLITE_OK
      })
    }
    return connection
  }
  function execute(input: unknown, read: boolean) {
    if (!input || typeof input !== 'object' || !('sql' in input) || typeof input.sql !== 'string') throw new Error('Expected a NoteGen database statement.')
    const { sql, values = [], expectedRows } = input as Statement
    if (!Array.isArray(values)) throw new Error('Expected database parameters.')
    const stmt = db().prepare(sql)
    const positional = values.map(sqlValue)
    const named = /\$[1-9]\d*/.test(sql)
    const parameters = named ? Object.fromEntries(positional.map((v,i) => ['$' + (i + 1), v])) : undefined
    if (read) return parameters ? stmt.all(parameters) : stmt.all(...positional)
    const report = parameters ? stmt.run(parameters) : stmt.run(...positional)
    const rowsAffected = Number(report.changes)
    if (expectedRows !== undefined && expectedRows !== rowsAffected) throw new Error('The record changed. Reopen it and try again.')
    return { rowsAffected, lastInsertId: Number(report.lastInsertRowid) }
  }
  const prefix = name === 'note' ? 'notegen.database.' : 'notegen.index.'
  return {
    ...(name === 'note' ? vectorCommands(db) : lexicalCommands(db)),
    [prefix+'select']: ({ payload }) => execute(payload, true),
    [prefix+'write']: ({ payload }) => execute(payload, false),
    [prefix+'transaction']: ({ payload }) => {
      if (!Array.isArray(payload.statements)) throw new Error('Expected a NoteGen record transaction.')
      const database = db()
      database.exec('BEGIN IMMEDIATE')
      try { for (const stmt of payload.statements) execute(stmt, false); database.exec('COMMIT') }
      catch (error) { database.exec('ROLLBACK'); throw error }
      return { saved: true }
    },
    [prefix+'close']: () => { connection?.close(); connection = undefined; return true },
  }
}
