import assert from 'node:assert/strict'
import test from 'node:test'
import { readNimiModelChoices } from './model-choices.ts'

test('speech and search availability do not gate writing and chat', () => {
  const shell = { getSlotState(id) {
    if (id === 'main') return { slotId: id, posture: 'cloud-configured', modelName: 'Notes' }
    if (id === 'speech') return { slotId: id, posture: 'local-feature-mismatch', modelName: 'Voice' }
    return null
  } }
  const choices = readNimiModelChoices(shell)
  assert.equal(choices.editorModel, 'main')
  assert.equal(choices.aiModelList[0].model, 'Notes')
  assert.equal(choices.audioModel, '')
  assert.equal(choices.embeddingModel, '')
})

test('a changed slot replaces the old choice and a disconnected session clears it', () => {
  const slot = { slotId: 'transcribe', posture: 'external-configured', modelName: 'Recorder' }
  const shell = { getSlotState: id => id === slot.slotId ? slot : null }
  assert.equal(readNimiModelChoices(shell).sttModel, 'transcribe')
  assert.equal(readNimiModelChoices(shell).primaryModel, '')
  slot.posture = 'external-configuration-blocked'
  assert.equal(readNimiModelChoices(shell).sttModel, '')
  assert.deepEqual(readNimiModelChoices(null).aiModelList, [])
})
