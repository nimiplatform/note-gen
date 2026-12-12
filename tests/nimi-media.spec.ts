import assert from 'node:assert/strict'
import test from 'node:test'
import type { NimiAppSession } from '@nimiplatform/app-shell'
import { validateNimiLocalAppTextSpecInput } from '@nimiplatform/sdk/app'
import { createNoteGenChatClient } from '../src/lib/nimi/chat'
import { bindNoteGenSession } from '../src/lib/nimi/session'
import { recognizeImageBlob } from '../src/lib/ocr'

function connect(ai: object, local = true) {
  const aiConfig = {
    get: async ({ slotId }: { slotId: string }) => {
      assert.equal(slotId, 'ocr')
      return {
        revision: '4',
        effectiveSelections: [{
          capabilityContract: 'document.ocr', state: 'ready',
          resource: { oneofKind: local ? 'local' : 'cloud' },
        }],
      }
    },
  }
  const scope = { signal: new AbortController().signal, client: { ai, aiConfig } }
  return bindNoteGenSession({
    getSnapshot: () => ({ runtime: { status: 'connected', scope } }),
    subscribe: () => () => {},
  } as unknown as NimiAppSession)
}

test('the public text contract accepts image references and the next turn after a tool call', async t => {
  let uploads = 0
  t.after(connect({
    artifacts: {
      uploadStream: async ({ body, mimeType, signal }: { body: Blob; mimeType: string; signal: AbortSignal }) => {
        uploads++
        assert.equal(mimeType, 'image/png')
        assert.equal(signal.aborted, false)
        assert.deepEqual([...new Uint8Array(await body.arrayBuffer())], [1, 2, 3])
        return { artifactId: 'image-1' }
      },
    },
    scenario: {
      execute: async ({ type, ...input }: { type: string }) => {
        assert.equal(type, 'text-generate')
        const turn = validateNimiLocalAppTextSpecInput(input)
        assert.deepEqual(turn.messages[0]?.parts, [
          { type: 'text', text: 'Read this note' },
          { type: 'artifact-ref', artifactId: 'image-1', mediaType: 'image/png' },
          { type: 'image-url', url: 'https://example.test/remote.png' },
        ])
        assert.equal(turn.messages[1]?.turnItems?.[0]?.type, 'output')
        assert.equal(turn.messages[2]?.turnItems?.[0]?.type, 'tool-result')
        return { traceId: 'test', output: { type: 'text-generate', finishReason: 'stop', items: [{ type: 'text', text: 'Done' }] } }
      },
    },
  }))
  const response = await createNoteGenChatClient().chat.completions.create({
    model: 'main', stream: false, messages: [
      { role: 'user', content: [
        { type: 'text', text: 'Read this note' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AQID' } },
        { type: 'image_url', image_url: { url: 'https://example.test/remote.png' } },
      ] },
      { role: 'assistant', content: 'Looking up the note.', tool_calls: [
        { type: 'function', id: 'call-1', function: { name: 'search_notes', arguments: '{}' } },
      ] },
      { role: 'tool', tool_call_id: 'call-1', content: 'Found it' },
    ],
  })
  assert.equal(response.choices[0].message.content, 'Done')
  assert.equal(uploads, 1)
})

test('cancellation during an upload prevents generation', async t => {
  const cancel = new AbortController()
  t.after(connect({
    artifacts: { uploadStream: async () => { cancel.abort(); return { artifactId: 'unused' } } },
  }))
  await assert.rejects(createNoteGenChatClient().chat.completions.create({
    model: 'main', stream: true, messages: [{ role: 'user', content: [
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } },
    ] }],
  }, { signal: cancel.signal }), { name: 'AbortError' })
})

test('the SDK job observer returns local OCR lines for the requested image only', async t => {
  const job = {
    jobId: 'ocr-1', scenarioType: 'document-ocr', status: 'completed', artifacts: [],
    createdAt: null, updatedAt: null, traceId: 'test', reasonCode: 'ACTION_EXECUTED', reasonDetail: '',
    progressPercent: 100, progressCurrentStep: 1, progressTotalSteps: 1,
  }
  const documentOcr = {
    imageArtifactId: 'note-1', width: 64, height: 64,
    words: ['Lunch', 'meeting', 'Wednesday'].map((text, index) => ({
      text, blockIndex: 0, lineIndex: index === 2 ? 1 : 0,
      box: { x1: 0, y1: 0, x2: 10, y2: 10 },
    })),
  }
  t.after(connect({
    artifacts: { uploadStream: async () => ({ artifactId: 'note-1' }) },
    scenarioJobs: {
      submit: async (input: unknown, options: unknown) => {
        assert.deepEqual(input, { type: 'document-ocr', imageArtifactId: 'note-1', languages: [] })
        assert.deepEqual(options, { routePolicy: 'local-only', selection: { slotId: 'ocr', expectedRevision: '4' } })
        return { job }
      },
      get: async (id: string) => {
        assert.equal(id, job.jobId)
        return { job, documentOcr, asset: null, voiceReference: null }
      },
    },
  }))
  const picture = new Blob(['note'], { type: 'image/png' })
  assert.equal(await recognizeImageBlob(picture), 'Lunch meeting\nWednesday')
  const { recognizeImageWithFallback } = await import('../src/lib/image-recognition')
  const stages: string[] = []
  const scan = await recognizeImageWithFallback({
    base64: 'data:image/png;base64,bm90ZQ==',
    localTextOnly: true,
    shouldGenerateDescription: true,
    onProgress: stage => stages.push(stage),
  })
  assert.deepEqual(stages, ['ocr'])
  assert.deepEqual(scan, { method: 'ocr', content: 'Lunch meeting\nWednesday', desc: 'Lunch meeting\nWednesday' })
  documentOcr.imageArtifactId = 'another-note'
  await assert.rejects(recognizeImageBlob(picture), /different image/)
})

test('a cloud OCR selection never receives the picture', async t => {
  t.after(connect({}, false))
  assert.equal(await recognizeImageBlob(new Blob(['note'], { type: 'image/png' })), '')
})
