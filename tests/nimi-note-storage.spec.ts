import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { noteWorkspace } from '../src-electron/workspace'
import { noteDatabaseCommands } from '../src-electron/notes-database'
import { createToolPages } from '../src/lib/agent/tool-pages'
import type { AgentTool } from '../src/lib/agent/types'

test('a Markdown note survives reopening the profile and exclusive creation protects its contents', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'notegen-notes-'))
  try {
    const input = {path:'河边.md',text:'小林整理路线。'}
    const call = (name:string, payload:Record<string,unknown>) =>
      noteWorkspace(root).commands[name]({payload} as Parameters<ReturnType<typeof noteWorkspace>['commands'][string]>[0])
    await call('note.create', input)
    await assert.rejects(async () => call('note.create', {...input,text:'不覆盖'}))
    await assert.rejects(async () => call('note.write', {...input,text:'替换',createNew:true}))
    assert.deepEqual(await call('note.read',{path:input.path}),{text:input.text})
    await call('note.write', {path:'目标.md', text:'existing'})
    await assert.rejects(async () => call('note.rename', {path:input.path, newPath:'目标.md'}))
    assert.deepEqual(await call('note.read',{path:'目标.md'}), {text:'existing'})
    await call('note.rename', {path:input.path, newPath:'改名.md'})
    assert.deepEqual(await call('note.read',{path:'改名.md'}), {text:input.text})
    assert.deepEqual(await call('note.exists',{path:input.path}), {exists:false})
    await assert.rejects(async () => call('note.read',{path:'../private.md'}))
  } finally { await rm(root,{force:true,recursive:true}) }
})

test('a rejected record transaction rolls back every earlier statement', async () => {
  const root = await mkdtemp(path.join(tmpdir(),'notegen-sql-'))
  const commands = noteDatabaseCommands(root)
  const call = (name:string,payload:Record<string,unknown>) => commands['notegen.database.'+name]({payload} as Parameters<typeof commands[string]>[0])
  try {
    const nullable = await call('select',{sql:'select $1 as optional',values:[undefined]}) as {optional:unknown}[]
    assert.equal(nullable[0].optional,null)
    await call('write',{sql:'create table marks (id integer primary key, content text not null)'})
    await call('write',{sql:'insert into marks values ($1,$2)',values:[1,'原文']})
    await assert.rejects(async () => call('transaction',{statements:[
      {sql:'update marks set content=$1 where id=$2',values:['修改',1],expectedRows:1},
      {sql:'update marks set content=$1 where id=$2',values:['第二条',2],expectedRows:1},
    ]}))
    const rows=await call('select',{sql:'select content from marks where id=$1',values:[1]}) as {content:string}[]
    assert.equal(rows[0].content,'原文')
  } finally { await call('close',{});await rm(root,{recursive:true,force:true}) }
})

test('large eligible tool sets remain discoverable within the 64-tool turn limit', async () => {
  const tools:AgentTool[] = Array.from({length:92},(_,i) => ({
    name:'note_'+i,title:'Note',description:'Read a note',category:'note',risk:'read',inputSchema:{type:'object'},
    execute:async()=>({ok:true,message:'OK'}),
  }))
  const pager=createToolPages()
  const first=pager.offer(tools)
  assert.equal(first.length,64)
  await pager.switchPage.execute({page:2},{} as Parameters<AgentTool['execute']>[1])
  const second=pager.offer(tools)
  assert.ok(second.length<=64)
  assert.deepEqual(new Set([...first,...second].filter(t=>t!==pager.switchPage)),new Set(tools))
})
import { DatabaseSync } from 'node:sqlite'
import { vectorCommands, lexicalCommands } from '../src-electron/knowledge-index'

test('ranking uses the Runtime embedding space and preserves source snapshots', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('CREATE TABLE vector_documents(id INTEGER PRIMARY KEY, filename TEXT, chunk_id INTEGER, content TEXT, embedding BLOB, space_id TEXT, updated_at INTEGER, UNIQUE(filename,chunk_id))')
    const commands = vectorCommands(() => db)
    const call = (operation: string, payload: Record<string,unknown>) =>
      commands['notegen.vector.'+operation]({payload} as Parameters<typeof commands[string]>[0])
    const row = (filename:string, embedding:string, space_id:string|null) => ({filename, chunk_id:0, content:filename, embedding, space_id, updated_at:1})
    await call('write',{operation:'replaceAll',documents:[row('树木','[0,1]','A'),row('路线','[1,0]','A'),row('不同空间','[1,0]','B'),row('旧索引','[1,0]',null)]})
    const results = await call('search',{queryEmbedding:[1,0],spaceId:'A',limit:2,threshold:0,filenames:null}) as {content:string}[]
    assert.deepEqual(results.map(result=>result.content),['路线','树木'])
    await assert.rejects(async()=>call('write',{operation:{replaceFile:'路线'},documents:[row('路线','broken','A')]}))
    const saved = await call('read',{filename:'路线'}) as {embedding:string;space_id:string}[]
    assert.deepEqual([JSON.parse(saved[0].embedding),saved[0].space_id],[[1,0],'A'])
  } finally {db.close()}
})

test('lexical index rejects a stale writer and preserves duplicate chunk positions', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`CREATE TABLE workspaces(id INTEGER PRIMARY KEY,name TEXT,generation INTEGER,revision INTEGER);
      CREATE TABLE sources(id INTEGER PRIMARY KEY,workspace INTEGER,name TEXT,signature TEXT,chunk_count INTEGER,term_count INTEGER);
      CREATE TABLE chunks(id INTEGER PRIMARY KEY,source INTEGER,ordinal INTEGER,length INTEGER);
      CREATE TABLE bodies(chunk INTEGER,content TEXT);
      CREATE TABLE postings(workspace INTEGER,term TEXT,chunk INTEGER,frequency INTEGER);
      INSERT INTO workspaces VALUES(1,'test',1,0);`)
    const replace = lexicalCommands(()=>db)['notegen.index.replace']
    const payload = {workspace:'test',generation:1,sourceKey:'城市.md',signature:'first',expectedSignature:null,
      definitions:[{content:'河边',length:1,terms:{'河边':1}}],ordinals:[0,0]}
    const invoke = (input:typeof payload)=>replace({payload:input} as Parameters<typeof replace>[0])
    assert.equal(await invoke(payload),true)
    assert.equal(await invoke({...payload,signature:'stale'}),false)
    assert.deepEqual(db.prepare('SELECT ordinal FROM chunks ORDER BY ordinal').all().map(x=>x.ordinal),[0,1])
    assert.equal(db.prepare('SELECT count(*) AS n FROM postings').get()?.n,2)
    assert.equal(db.prepare('SELECT revision FROM workspaces').get()?.revision,1)
  } finally {db.close()}
})

test('externalizeInlineScripts moves executable inline scripts to same-origin assets and preserves JSON data scripts', async () => {
  const { externalizeInlineScripts } = await import('../vite.web.config')
  const sampleHtml = [
    '<!doctype html><html><head>',
    '<script src="/assets/app.js"></script>',
    '<script>self.__next_f=self.__next_f||[];self.__next_f.push([1,"hello"])</script>',
    '<script type="module">console.log("mod")</script>',
    '<script type="application/json" id="__NEXT_DATA__">{"page":"/"}</script>',
    '<script type="application/ld+json">{"@type":"Thing"}</script>',
    '</head><body></body></html>',
  ].join('')
  const { html, inlineScripts } = externalizeInlineScripts(sampleHtml, 'assets', 'index.html')
  assert.equal(inlineScripts.length, 2)
  assert.ok(inlineScripts.every(script => /^assets\/inline\/[a-f0-9]{64}\.js$/.test(script.fileName)))
  assert.match(html, /<script src="\/assets\/inline\/[a-f0-9]{64}\.js"><\/script>/)
  assert.match(html, /<script type="module" src="\/assets\/inline\/[a-f0-9]{64}\.js"><\/script>/)
  assert.match(html, /<script type="application\/json" id="__NEXT_DATA__">\{"page":"\/"\}<\/script>/)
  assert.match(html, /<script type="application\/ld\+json">\{"@type":"Thing"\}<\/script>/)
})


