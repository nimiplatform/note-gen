import { link, lstat, mkdir, readFile, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { linkSync, unlinkSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { NimiElectronCommandHandler } from '@nimiplatform/kit/shell/electron/main'
import type { NimiLocalAppIntegrationClient } from '@nimiplatform/sdk/app'

const id = 'io.github.nimiplatform.note-gen.workspace.v1'
const maxNoteBytes = 128 * 1024
const relativePath = {type: 'string', maxLength: 2048}
const text = {type: 'string', maxLength: maxNoteBytes}
const schema = (properties: object, required: string[]) => JSON.stringify({type: 'object', properties, required, additionalProperties: false})
const entrySchema = {type:'object', properties: { name:relativePath, isFile:{type:'boolean'}, isDirectory:{type:'boolean'}, isSymlink:{type:'boolean'} }, required:['name','isFile','isDirectory','isSymlink'], additionalProperties:false}
const definitions = [
  ['list', 'List Markdown notes and folders', 'read', schema({path:relativePath},['path']), schema({entries:{type:'array',items:entrySchema}},['entries'])],
  ['read', 'Read a Markdown note', 'read', schema({path:relativePath},['path']), schema({text},['text'])],
  ['write', 'Save a Markdown note', 'write', schema({path:relativePath,text},['path','text']), schema({saved:{type:'boolean'}},['saved'])],
  ['create', 'Create a Markdown note', 'write', schema({path:relativePath,text},['path','text']), schema({saved:{type:'boolean'}},['saved'])],
  ['rename', 'Rename a Markdown note', 'write', schema({path:relativePath,newPath:relativePath},['path','newPath']), schema({saved:{type:'boolean'}},['saved'])],
  ['mkdir', 'Create a note folder', 'write', schema({path:relativePath},['path']), schema({saved:{type:'boolean'}},['saved'])],
  ['exists', 'Check a note or folder', 'read', schema({path:relativePath},['path']), schema({exists:{type:'boolean'}},['exists'])],
]
const operations = definitions.map(([verb,displayName,effect,inputSchemaJson,outputSchemaJson]) => ({
  name:'note.'+verb, displayName, description: displayName+' in the NoteGen workspace on this PC.',
  effect, inputSchemaJson, outputSchemaJson, supportsCancel:false as const, retryPolicy:'none' as const,
}))

export function noteWorkspace(profile: string) {
  const selectionFile = path.join(profile, 'workspace-selection.json')
  async function loadRoot() {
    let selected: string
    try {
      selected = JSON.parse(await readFile(selectionFile, 'utf8'))
      if (typeof selected !== 'string' || !path.isAbsolute(selected)) throw new Error('NOTE_INVALID_WORKSPACE')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      selected = path.join(profile, 'article')
      await mkdir(selected, { recursive: true })
    }
    return realpath(selected)
  }
  let ready = loadRoot()
  async function resolveFile(value: unknown, root: string) {
    if (typeof value !== 'string' || value.length>2048 || value.includes('\\') || value.includes(':') || value.includes('\0')) throw new Error('NOTE_INVALID_PATH')
    const parts = value ? value.split('/') : []
    if (parts.some(part=>!part || part.startsWith('.') || /[<>|?*"\x00-\x1f]/.test(part) || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw new Error('NOTE_INVALID_PATH')
    let candidate = root
    for (const part of parts) {
      candidate = path.join(candidate, part)
      const info = await lstat(candidate).catch((error:NodeJS.ErrnoException)=>{if(error.code==='ENOENT')return null;throw error})
      if (info?.isSymbolicLink()) throw new Error('NOTE_LINK_UNSUPPORTED')
    }
    return candidate
  }
  async function run(name:string, payload:Record<string,unknown>, remote=false) {
    const root = await ready
    const file=await resolveFile(payload.path, root)
    const isNote=/\.(md|markdown)$/i.test(file)
    if (name==='note.list') {
      const entries=(await readdir(file,{withFileTypes:true})).filter(e=>!e.isSymbolicLink() && !e.name.startsWith('.') && (e.isDirectory() || /\.(md|markdown)$/i.test(e.name)))
      return { entries: entries.map(e=>({name:e.name,isFile:e.isFile(),isDirectory:e.isDirectory(),isSymlink:false})) }
    }
    if (name==='note.exists') {
      const info=await lstat(file).catch((e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return null;throw e})
      return {exists:!!info && (info.isDirectory() || isNote)}
    }
    if (name==='note.mkdir') {await mkdir(file,{recursive:true});return {saved:true}}
    if (!isNote) throw new Error('NOTE_EXPECTED_MARKDOWN')
    if (name === 'note.rename') {
      const destination = await resolveFile(payload.newPath, root)
      if (path.dirname(file) !== path.dirname(destination) || !/\.(md|markdown)$/i.test(destination) || !(await lstat(file)).isFile())
        throw new Error('Choose a Markdown filename in the same folder.')
      // Keep the two directory changes together so another note command cannot save between them.
      linkSync(file, destination)
      try { unlinkSync(file) }
      catch (error) { unlinkSync(destination); throw error }
      return {saved:true}
    }
    if(name==='note.read') {
      if(remote && (await lstat(file)).size>maxNoteBytes)throw new Error('NOTE_TOO_LARGE')
      return {text:await readFile(file,'utf8')}
    }
    if((name==='note.write' || name==='note.create') && typeof payload.text==='string') {
      if(remote && Buffer.byteLength(payload.text)>maxNoteBytes)throw new Error('NOTE_TOO_LARGE')
      const temp=path.join(path.dirname(file),'.notegen-'+randomUUID())
      try {
        await writeFile(temp,payload.text,{flag:'wx',mode:0o600})
        if (name === 'note.create' || payload.createNew === true) await link(temp,file)
        else await rename(temp,file)
      }
      finally {await unlink(temp).catch(error=>{if(error.code!=='ENOENT')throw error})}
      return {saved:true}
    }
    throw new Error('NOTE_OPERATION_UNAVAILABLE')
  }
  const commands:Record<string,NimiElectronCommandHandler> = {}
  for(const operation of operations) commands[operation.name]=({payload})=>run(operation.name,payload)
  // Record attachments live beside note.db. Only Markdown operations enter the Web integration.
  async function recordMediaPath(value: unknown) {
    if (typeof value !== 'string' || !/^(?:(?:image|screenshot)\/[^/]+\.(?:png|jpe?g|gif|webp|bmp|ico|svg)|thumbnail\/records\/[^/]+\.(?:png|webp)|recordings\/[^/]+\.(?:wav|mp3|mp4|m4a|webm|ogg|flac|aac|wma))$/i.test(value)) {
      throw new Error('Invalid NoteGen record attachment.')
    }
    return resolveFile(value, profile)
  }
  commands['notegen.media.read'] = async ({ payload }) => {
    const file = await recordMediaPath(payload.path)
    return new Uint8Array(await readFile(file))
  }
  commands['notegen.media.exists'] = async ({ payload }) => {
    const file = await recordMediaPath(payload.path)
    try { return (await lstat(file)).isFile() }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  }
  commands['notegen.media.create'] = async ({ payload }) => {
    const file = await recordMediaPath(payload.path)
    if (!(payload.bytes instanceof Uint8Array) || !payload.bytes.byteLength) throw new Error('Empty record attachment.')
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, payload.bytes, { flag: 'wx', mode: 0o600 })
    return { saved: true }
  }
  commands['notegen.media.remove'] = async ({ payload }) => {
    const file = await recordMediaPath(payload.path)
    try { await unlink(file) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    return { removed: true }
  }
  commands['note.select-workspace'] = async () => {
    const { dialog } = await import('electron')
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'] })
    if (result.canceled || !result.filePaths.length) return { selected: false }
    const chosen = await realpath(result.filePaths[0])
    const temporary = selectionFile + '.' + randomUUID()
    try {
      await writeFile(temporary, JSON.stringify(chosen), { flag: 'wx', mode: 0o600 })
      await rename(temporary, selectionFile)
    } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error }) }
    ready = Promise.resolve(chosen)
    return { selected: true }
  }
  function provide(integration:NimiLocalAppIntegrationClient) {
    let stopped=false
    let target=''
    async function stop() {
      stopped=true
      if(target){const ref=target;target=''; await integration.unregisterProvider({targetRef:ref})}
    }
    async function listen() {
      const descriptor = { integrationId: id, displayName: 'NoteGen', skill: 'Browse, read and save Markdown notes in the primary PC workspace.', operations }
      const registration = await integration.registerProvider(descriptor)
      target=registration.targetRef
      if(stopped){await stop();return}
      while(!stopped) {
        const batch=await integration.pollProvider({waitMs:25000})
        for(const call of batch.calls) {
          if(stopped)return
          let resultJson='',errorCode=''
          try {
            if(call.targetRef!==target || !call.consumerRef || !operations.some(op=>op.name===call.operation))throw new Error('NOTE_OPERATION_UNAVAILABLE')
            resultJson=JSON.stringify(await run(call.operation,JSON.parse(call.inputJson),true))
          } catch {errorCode='NOTE_OPERATION_FAILED'}
          if(!stopped)await integration.completeProvider({callId:call.callId,resultJson,errorCode})
        }
      }
    }
    void listen().catch(async error => {
      if (stopped) return
      console.error('NoteGen workspace provider failed:', error instanceof Error ? error.message : String(error))
      await stop().catch(() => {})
    })
    return ()=>{void stop().catch(()=>{})}
  }
  return {commands,provide}
}
