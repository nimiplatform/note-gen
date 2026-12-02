import type { DatabaseSync } from 'node:sqlite'
import type { NimiElectronCommandHandler } from '@nimiplatform/kit/shell/electron/main'
import { z } from 'zod'

const vectorRow = z.object({
  filename: z.string(), chunk_id: z.number().int(), content: z.string(),
  embedding: z.string(), space_id: z.string().min(1).nullish(), updated_at: z.number(),
})
const writeInput = z.object({
  operation: z.union([z.literal('upsert'), z.literal('replaceAll'), z.object({ replaceFile: z.string() })]),
  documents: z.array(vectorRow),
})
const queryInput = z.object({
  queryEmbedding: z.array(z.number()).nonempty(), spaceId: z.string().min(1),
  limit: z.number().int().nonnegative(), threshold: z.number(), filenames: z.array(z.string()).nullable(),
})
const lexicalInput = z.object({
  workspace: z.string(), generation: z.number().int(), sourceKey: z.string(), signature: z.string(),
  expectedSignature: z.string().nullable(), ordinals: z.array(z.number().int().nonnegative()),
  definitions: z.array(z.object({ content: z.string(), length: z.number().int().nonnegative(), terms: z.record(z.string(), z.number().int().positive()) })),
})

function decodeVector(value: unknown): number[] | null {
  if (value instanceof Uint8Array) {
    if (!value.byteLength || value.byteLength % 8) return null
    const view = new DataView(value.buffer, value.byteOffset, value.byteLength)
    return Array.from({ length: value.byteLength / 8 }, (_, i) => view.getFloat64(i * 8, true))
  }
  if (typeof value !== 'string') return null
  let row: unknown
  try { row = JSON.parse(value) } catch { return null }
  return Array.isArray(row) && row.length && row.every(n => typeof n === 'number' && Number.isFinite(n)) ? row : null
}

function transaction<T>(db: DatabaseSync, begin: 'BEGIN' | 'BEGIN IMMEDIATE', action: () => T): T {
  db.exec(begin)
  try {
    const result = action()
    db.exec('COMMIT')
    return result
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function vectorCommands(open: () => DatabaseSync): Record<string, NimiElectronCommandHandler> {
  return {
    'notegen.vector.read': ({ payload }) => {
      const { filename } = z.object({ filename: z.string().nullable() }).parse(payload)
      const db = open()
      const columns = 'filename,chunk_id,content,embedding,space_id,updated_at'
      const rows = filename === null
        ? db.prepare('SELECT ' + columns + ' FROM vector_documents ORDER BY filename,chunk_id').all()
        : db.prepare('SELECT id,' + columns + ' FROM vector_documents WHERE filename=? ORDER BY chunk_id').all(filename)
      return rows.map(row => ({ ...row, embedding: typeof row.embedding === 'string' ? row.embedding : JSON.stringify(decodeVector(row.embedding)) }))
    },
    'notegen.vector.write': ({ payload }) => {
      const { operation, documents } = writeInput.parse(payload)
      const db = open()
      return transaction(db, 'BEGIN IMMEDIATE', () => {
        if (operation === 'replaceAll') db.exec('DELETE FROM vector_documents')
        if (typeof operation === 'object') {
          if (new Set(documents.map(row => row.space_id)).size > 1) throw new Error('The embedding space changed during indexing.')
          db.prepare('DELETE FROM vector_documents WHERE filename=?').run(operation.replaceFile)
        }
        const insert = db.prepare('INSERT INTO vector_documents(filename,chunk_id,content,embedding,space_id,updated_at) VALUES(?,?,?,?,?,?) ' +
          (operation === 'upsert' ? 'ON CONFLICT(filename,chunk_id) DO UPDATE SET content=excluded.content,embedding=excluded.embedding,space_id=excluded.space_id,updated_at=excluded.updated_at' : ''))
        for (const row of documents) {
          const vector = decodeVector(row.embedding)
          if (row.space_id && !vector) throw new Error('Invalid embedding for a named space.')
          const bytes = vector && Buffer.alloc(vector.length * 8)
          if (bytes && vector) vector.forEach((n, i) => bytes.writeDoubleLE(n, i * 8))
          insert.run(typeof operation === 'object' ? operation.replaceFile : row.filename, row.chunk_id, row.content, bytes ?? row.embedding, row.space_id ?? null, row.updated_at)
        }
        return { saved: true }
      })
    },
    'notegen.vector.search': ({ payload }) => {
      const { queryEmbedding, spaceId, limit, threshold, filenames } = queryInput.parse(payload)
      const db = open()
      const queryNorm = Math.sqrt(queryEmbedding.reduce((sum, n) => sum + n * n, 0))
      if (!queryNorm || !limit || filenames?.length === 0) return []
      return transaction(db, 'BEGIN', () => {
        const select = db.prepare('SELECT id,embedding FROM vector_documents WHERE space_id=?' +
          (filenames ? ' AND filename IN (SELECT value FROM json_each(?))' : ''))
        const best: { id: number; score: number }[] = []
        for (const row of select.iterate(...(filenames ? [spaceId, JSON.stringify(filenames)] : [spaceId]))) {
          const vector = decodeVector(row.embedding)
          if (!vector || vector.length !== queryEmbedding.length) continue
          let dot = 0, squaredLength = 0
          for (let i = 0; i < vector.length; i++) {
            dot += vector[i] * queryEmbedding[i]
            squaredLength += vector[i] * vector[i]
          }
          const score = dot / (queryNorm * Math.sqrt(squaredLength))
          if (!Number.isFinite(score) || score < threshold) continue
          const id = Number(row.id)
          const position = best.findIndex(hit => hit.score < score || (hit.score === score && hit.id > id))
          if (position >= 0) best.splice(position, 0, { id, score })
          else if (best.length < limit) best.push({ id, score })
          if (best.length > limit) best.pop()
        }
        const get = db.prepare('SELECT id,filename,chunk_id,content FROM vector_documents WHERE id=?')
        return best.map(hit => ({ ...get.get(hit.id), similarity: hit.score }))
      })
    },
  }
}

export function lexicalCommands(open: () => DatabaseSync): Record<string, NimiElectronCommandHandler> {
  return {
    'notegen.index.replace': ({ payload }) => {
      const input = lexicalInput.parse(payload)
      const db = open()
      const chunks = input.ordinals.map(index => {
        const chunk = input.definitions[index]
        if (!chunk) throw new Error('Invalid lexical index chunk ordinal.')
        return chunk
      })
      return transaction(db, 'BEGIN IMMEDIATE', () => {
        const workspace = db.prepare('UPDATE workspaces SET revision=revision+1 WHERE name=? AND generation=? AND (SELECT signature FROM sources WHERE workspace=workspaces.id AND name=?) IS ? RETURNING id')
          .get(input.workspace, input.generation, input.sourceKey, input.expectedSignature)
        if (!workspace) return false
        db.prepare('DELETE FROM sources WHERE workspace=? AND name=?').run(workspace.id, input.sourceKey)
        const source = db.prepare('INSERT INTO sources(workspace,name,signature,chunk_count,term_count) VALUES(?,?,?,?,?)')
          .run(workspace.id, input.sourceKey, input.signature, chunks.length, chunks.reduce((sum,c) => sum+c.length, 0)).lastInsertRowid
        const occurrences = db.prepare('INSERT INTO chunks(source,ordinal,length) VALUES(?,?,?)')
        const bodies = db.prepare('INSERT INTO bodies(chunk,content) VALUES(?,?)')
        const postings = db.prepare('INSERT INTO postings(workspace,term,chunk,frequency) SELECT ?,key,?,value FROM json_each(?)')
        chunks.forEach((chunk, ordinal) => {
          const id = occurrences.run(source, ordinal, chunk.length).lastInsertRowid
          bodies.run(id, chunk.content)
          postings.run(workspace.id, id, JSON.stringify(chunk.terms))
        })
        return true
      })
    },
  }
}
