import { createNimiAppRecordStore } from '@nimiplatform/kit/core/app-record-storage'
import type { NimiAppScope } from '@nimiplatform/app-shell'
import { requireNoteGenScope } from './session'

type Preference = { id: string; value: unknown }
function parse(value: unknown): Preference {
  if (!value || typeof value !== 'object' || !('id' in value) || typeof value.id !== 'string' || !('value' in value)) {
    throw new Error('Invalid NoteGen preference record.')
  }
  return { id: value.id, value: value.value }
}

const instances = new WeakMap<AbortSignal, Map<string, Store>>()
type Listener = (key: string, value: unknown) => void

export class Store {
  private readonly records
  private readonly listeners = new Set<Listener>()
  private readonly pending = new Map<string, Preference | null>()
  // The Web direct channel is bounded. Share concurrent reads for a key and
  // run this store's preference reads in order during the workbench bootstrap.
  private readonly reads = new Map<string, Promise<Preference | null>>()
  private readQueue: Promise<unknown> = Promise.resolve()
  private writes: Promise<void> = Promise.resolve()

  private constructor(private readonly scope: NimiAppScope, name: string, private readonly immediate: boolean) {
    this.records = createNimiAppRecordStore(scope.client.storage.assets, 'preferences/' + encodeURIComponent(name), parse)
  }

  static async load(name: string, options?: { autoSave?: boolean | number; defaults?: Record<string, unknown> }) {
    const scope = requireNoteGenScope()
    let group = instances.get(scope.signal)
    if (!group) { group = new Map(); instances.set(scope.signal, group) }
    let store = group.get(name)
    if (!store) {
      store = new Store(scope, name, options?.autoSave !== false)
      group.set(name, store)
    }
    return store
  }

  async get<T>(key: string): Promise<T | undefined> {
    this.scope.signal.throwIfAborted()
    if (this.pending.has(key)) return this.pending.get(key)?.value as T | undefined
    let request = this.reads.get(key)
    if (!request) {
      const read = () => {
        this.scope.signal.throwIfAborted()
        return this.records.read(key)
      }
      request = this.readQueue.then(read, read).finally(() => this.reads.delete(key))
      this.readQueue = request
      this.reads.set(key, request)
    }
    const record = await request
    this.scope.signal.throwIfAborted()
    return record?.value as T | undefined
  }
  async has(key: string) { return (await this.get(key)) !== undefined }
  async set<T>(key: string, value: T) {
    if (value === undefined) { await this.delete(key); return }
    this.scope.signal.throwIfAborted()
    this.pending.set(key, { id: key, value })
    for (const notify of this.listeners) notify(key, value)
    if (this.immediate) await this.save()
  }
  async delete(key: string) {
    if (!await this.has(key)) return false
    this.pending.set(key, null)
    for (const notify of this.listeners) notify(key, undefined)
    if (this.immediate) await this.save()
    return true
  }
  async entries<T>(): Promise<[string, T][]> {
    const all = new Map((await this.records.list()).map(row => [row.id, row.value as T]))
    this.scope.signal.throwIfAborted()
    for (const [key, pending] of this.pending) {
      if (pending) all.set(key, pending.value as T)
      else all.delete(key)
    }
    return [...all]
  }
  async keys() { return (await this.entries()).map(([key]) => key) }
  async values<T>() { return (await this.entries<T>()).map(([, value]) => value) }
  async clear() { for (const key of await this.keys()) await this.delete(key) }
  async reload() { await this.writes; this.scope.signal.throwIfAborted() }
  save() {
    const run = async () => {
      for (const [key, record] of [...this.pending]) {
        this.scope.signal.throwIfAborted()
        if (record) await this.records.write(record)
        else await this.records.remove(key)
        if (this.pending.get(key) === record) this.pending.delete(key)
      }
    }
    this.writes = this.writes.then(run, run)
    return this.writes
  }
  async onChange<T>(callback: (key: string, value: T | undefined) => void) {
    const listener: Listener = (key, value) => callback(key, value as T | undefined)
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  onKeyChange<T>(key: string, callback: (value: T | undefined) => void) {
    return this.onChange<T>((changed, value) => { if (key === changed) callback(value) })
  }
}
