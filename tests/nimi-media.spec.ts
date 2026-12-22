import assert from 'node:assert/strict'
import test from 'node:test'
import type { NimiAppSession } from '@nimiplatform/app-shell'
import { validateNimiLocalAppScenarioSpec, validateNimiLocalAppTextSpecInput } from '@nimiplatform/sdk/app'
import { createNoteGenChatClient } from '../src/lib/nimi/chat'
import useRecordingStore from '../src/stores/recording'
import { bindNoteGenSession, requireNoteGenScope } from '../src/lib/nimi/session'
import { recognizeImageBlob } from '../src/lib/ocr'
import { transcribeRecording } from '../src/lib/nimi/transcription'
import { normalizeTranscriptionMode } from '../src/lib/speech/preferences'

function connect(ai: object, local = true, transcription?: object, signal = new AbortController().signal) {
  const aiConfig = {
    get: async ({ slotId }: { slotId: string }) => {
      if (transcription) {
        assert.equal(slotId, 'transcribe')
        return { revision: '9', effectiveSelections: [{ capabilityContract: 'audio.transcribe', ...transcription }] }
      }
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
  const scope = { signal, client: { ai, aiConfig } }
  return bindNoteGenSession({
    getSnapshot: () => ({ revoked: false, view: { viewKey: 'notes', scope } }),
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
        assert.deepEqual(validateNimiLocalAppScenarioSpec(input, false), {
          type: 'document-ocr',
          imageArtifactId: 'note-1',
          languages: ['chi_sim', 'chi_tra', 'eng', 'jpn', 'kor'],
        })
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

test('old recording preferences keep the intended restriction after hydration', () => {
  assert.equal(normalizeTranscriptionMode('local'), 'local')
  assert.equal(normalizeTranscriptionMode('model'), 'model')
  assert.equal(normalizeTranscriptionMode('auto'), 'model')
  assert.equal(normalizeTranscriptionMode(undefined), 'local')
})

test('microphone capture stops on cancellation or revocation and cannot cross sessions', async t => {
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const recorder = Object.getOwnPropertyDescriptor(globalThis, 'MediaRecorder')
  const track = { stop: t.mock.fn() }
  const stream = { getTracks: () => [track] }
  const permission = Promise.withResolvers<typeof stream>()
  const clear = t.mock.method(globalThis, 'clearInterval')
  class Recorder {
    static isTypeSupported() { return true }
    state = 'inactive'
    stream = stream
    mimeType = 'audio/wav'
    onstop?: () => void
    ondataavailable?: (event: { data: Blob }) => void
    start() { this.state = 'recording'; active = this }
    stop() { this.state = 'inactive' }
  }
  let active: Recorder | undefined
  const state = useRecordingStore.getState()
  t.after(() => {
    state.cancelRecording()
    if (navigator) Object.defineProperty(globalThis, 'navigator', navigator)
    else Reflect.deleteProperty(globalThis, 'navigator')
    if (recorder) Object.defineProperty(globalThis, 'MediaRecorder', recorder)
    else Reflect.deleteProperty(globalThis, 'MediaRecorder')
  })
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { mediaDevices: { getUserMedia: () => permission.promise } },
  })
  Object.defineProperty(globalThis, 'MediaRecorder', { configurable: true, value: Recorder })
  const first = new AbortController()
  const unbind = connect({}, true, undefined, first.signal)
  const pending = state.startRecording('local')
  first.abort()
  unbind()
  permission.resolve(stream)
  await pending
  assert.equal(track.stop.mock.callCount(), 1)
  assert.equal(useRecordingStore.getState().isRecording, false)

  const second = new AbortController()
  const disconnect = connect({}, true, undefined, second.signal)
  await state.startRecording('local')
  state.cancelRecording()
  assert.equal(track.stop.mock.callCount(), 2)
  await state.startRecording('local')
  const stopped = state.stopRecording()
  const lateStop = active!.onstop!
  second.abort()
  disconnect()
  assert.equal(await stopped, null)
  assert.equal(track.stop.mock.callCount(), 3)
  assert.equal(useRecordingStore.getState().isRecording, false)
  const third = new AbortController()
  t.after(connect({}, true, undefined, third.signal))
  await state.startRecording('local')
  lateStop()
  assert.equal(useRecordingStore.getState().isRecording, true)
  active!.ondataavailable!({ data: new Blob(['current']) })
  const done = state.stopRecording()
  active!.onstop!()
  const result = await done
  assert.ok(result)
  assert.equal(result.mode, 'local')
  assert.equal(result.scope.signal, third.signal)
  assert.equal(await result.audio.text(), 'current')
  assert.equal(track.stop.mock.callCount(), 4)
  assert.ok(clear.mock.callCount() >= 3)
  third.abort()
  await assert.rejects(transcribeRecording(result), { name: 'AbortError' })
})

test('local transcription blocks cloud, external and unavailable choices before uploading audio', async () => {
  const audio = new Blob(['recording'], { type: 'audio/wav' })
  for (const route of ['cloud', 'external', 'local']) {
    let uploads = 0
    const disconnect = connect({
      artifacts: { uploadStream: async () => { uploads++; return { artifactId: 'unexpected' } } },
    }, true, { state: route === 'local' ? 'unavailable' : 'ready', resource: { oneofKind: route } })
    try {
      await assert.rejects(transcribeRecording({ audio, mode: 'local', scope: requireNoteGenScope() }), { reason: 'localModelRequired' })
      assert.equal(uploads, 0)
    } finally {
      disconnect()
    }
  }
})

test('transcription submits the captured revision and enforces the chosen privacy mode', async () => {
  for (const mode of ['local', 'model'] as const) {
    const calls: unknown[] = []
    const disconnect = connect({
      artifacts: { uploadStream: async () => ({ artifactId: 'audio-1' }) },
      scenarioJobs: {
        submit: async (_input: unknown, options: unknown) => {
          calls.push(options)
          throw new Error('revision changed')
        },
      },
    }, true, mode === 'local' ? {
      state: 'ready', localLoadoutRevision: '7', resource: { oneofKind: 'local', local: { loadoutRef: 'loadout' } },
    } : { state: 'ready', resource: { oneofKind: 'cloud' } })
    try {
      await assert.rejects(transcribeRecording({ audio: new Blob(['sample'], { type: 'audio/wav' }), mode, scope: requireNoteGenScope() }), /revision changed/)
      const selection = { slotId: 'transcribe', expectedRevision: '9' }
      assert.deepEqual(calls, mode === 'local' ? [{
        routePolicy: 'local-only',
        selection: { ...selection, expectedLocalLoadoutRef: 'loadout', expectedLocalLoadoutRevision: '7' },
      }] : [{ selection }])
    } finally {
      disconnect()
    }
  }
})
