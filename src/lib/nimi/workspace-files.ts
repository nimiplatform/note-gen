import { invokeShell } from '@nimiplatform/kit/shell/renderer/bridge'
import { requireNoteGenScope } from './session'
import { BaseDirectory, type DirEntry } from '@tauri-apps/plugin-fs'

type FileOptions = { baseDir?: BaseDirectory }
const integrationId = 'io.github.nimiplatform.note-gen.workspace.v1'
const prefix = '/NoteGen/article'
export function appDataDir() { return Promise.resolve('/NoteGen') }
export async function join(...parts:string[]) { return parts.join('/').replace(/\\/g,'/').replace(/\/{2,}/g,'/') }

function notePath(input:string | URL, options?:FileOptions) {
  const name = String(input).replace(/\\/g,'/')
  if(name===prefix || (name==='article' && options?.baseDir===BaseDirectory.AppData))return ''
  if(name.startsWith(prefix+'/'))return name.slice(prefix.length+1)
  if(name.startsWith('article/') && options?.baseDir===BaseDirectory.AppData)return name.slice(8)
  throw new Error('Select a note in the NoteGen workspace.')
}
async function call<T>(operation:string,payload:Record<string,unknown>):Promise<T> {
  const scope=requireNoteGenScope()
  if(!process.env.NEXT_PUBLIC_NOTEGEN_WEB_CONFIG) {
    const result=await invokeShell<T>(operation,payload);scope.signal.throwIfAborted();return result
  }
  const api=scope.client.integration
  const workspaces = (await api.listCatalog()).filter(target => target.integrationId === integrationId && target.available)
  scope.signal.throwIfAborted()
  if (!workspaces.length) throw new Error('Open NoteGen on your primary PC to use its Markdown workspace.')
  const targets = workspaces.filter(target => target.permittedOperations.includes(operation))
  if (!targets.length) throw new Error('In Nimi Home, allow this Web App to use ' + operation + ' on the NoteGen workspace.')
  if (targets.length > 1) throw new Error('More than one NoteGen workspace allows ' + operation + '. Select one workspace for this App in Home.')
  let result=await api.invoke({targetRef:targets[0].targetRef,operation,inputJson:JSON.stringify(payload)})
  while(result.status==='accepted') {
    scope.signal.throwIfAborted()
    await new Promise(resolve=>setTimeout(resolve,120))
    result=await api.getCall({callId:result.callId})
  }
  scope.signal.throwIfAborted()
  if(result.status!=='completed')throw new Error(result.errorCode || 'The PC could not complete the note operation.')
  return JSON.parse(result.resultJson)
}
export async function readDir(input:string|URL,options?:FileOptions):Promise<DirEntry[]> {
  return (await call<{entries:DirEntry[]}>('note.list',{path:notePath(input,options)})).entries
}
export async function exists(input:string|URL,options?:FileOptions) {
  return (await call<{exists:boolean}>('note.exists',{path:notePath(input,options)})).exists
}
export async function mkdir(input:string|URL,options?:FileOptions & {recursive?:boolean}) {
  await call('note.mkdir',{path:notePath(input,options)})
}
export async function readTextFile(input:string|URL,options?:FileOptions) {
  return (await call<{text:string}>('note.read',{path:notePath(input,options)})).text
}
export async function renameNote(source: string, destination: string, options?: FileOptions) {
  await call('note.rename', {path: notePath(source, options), newPath: notePath(destination, options)})
}
export async function writeTextFile(input:string|URL,text:string,options?:FileOptions & {createNew?:boolean}) {
  await call(options?.createNew ? 'note.create' : 'note.write', { path: notePath(input, options), text })
}
