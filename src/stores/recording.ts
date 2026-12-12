import { create } from 'zustand'
import { requireNoteGenScope } from '@/lib/nimi/session'
import type { RecordingInput } from '@/lib/nimi/transcription'
import type { TranscriptionMode } from '@/lib/speech/types'

interface RecordingState {
  isRecording: boolean
  isPaused: boolean
  recordingDuration: number
  startRecording: (mode: TranscriptionMode) => Promise<void>
  pauseRecording: () => void
  resumeRecording: () => void
  stopRecording: () => Promise<RecordingInput | null>
  cancelRecording: () => void
}

interface Capture {
  scope: RecordingInput['scope']
  mode: TranscriptionMode
  recorder?: MediaRecorder
  timer?: ReturnType<typeof setInterval>
  finish?: (result: RecordingInput | null) => void
}

const idle = { isRecording: false, isPaused: false, recordingDuration: 0 }

const useRecordingStore = create<RecordingState>((set) => {
  let current: Capture | undefined

  const release = (capture: Capture, audio?: Blob) => {
    if (current !== capture) return
    current = undefined
    const { recorder, scope, mode } = capture
    scope.signal.removeEventListener('abort', cancelRecording)
    clearInterval(capture.timer)
    if (recorder) {
      recorder.ondataavailable = null
      recorder.onstop = null
      if (recorder.state !== 'inactive') recorder.stop()
      recorder.stream.getTracks().forEach(track => track.stop())
    }
    set(idle)
    capture.finish?.(audio && !scope.signal.aborted ? { audio, scope, mode } : null)
  }

  const cancelRecording = () => {
    if (current) release(current)
  }

  return {
    ...idle,
    cancelRecording,
    startRecording: async (mode) => {
      if (current) return
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('当前环境不支持麦克风录音，请检查 Android WebView 或应用权限配置')
      }
      const scope = requireNoteGenScope()
      const capture: Capture = { scope, mode }
      current = capture
      scope.signal.addEventListener('abort', cancelRecording, { once: true })
      let stream: MediaStream | undefined
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        // Permission can resolve after the session ended or a new recording started.
        if (current !== capture) {
          stream.getTracks().forEach(track => track.stop())
          return
        }
        const mimeType = [
          'audio/wav', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm',
        ].find(type => MediaRecorder.isTypeSupported(type)) ?? 'audio/webm'
        const recorder = new MediaRecorder(stream, { mimeType })
        capture.recorder = recorder
        const chunks: Blob[] = []
        recorder.ondataavailable = event => {
          if (current === capture && event.data.size > 0) chunks.push(event.data)
        }
        recorder.onstop = () => {
          if (current === capture) release(capture, new Blob(chunks, { type: recorder.mimeType || mimeType }))
        }
        recorder.start()
        capture.timer = setInterval(() => {
          if (recorder.state === 'recording') {
            set(state => ({ recordingDuration: state.recordingDuration + 1 }))
          }
        }, 1000)
        set({ isRecording: true })
      } catch (error) {
        if (current !== capture) return
        if (!capture.recorder) stream?.getTracks().forEach(track => track.stop())
        release(capture)
        if (error instanceof DOMException) {
          if (error.name === 'NotAllowedError') {
            throw new Error('麦克风权限被拒绝，请在系统设置中允许 NoteGen 访问麦克风')
          } else if (error.name === 'NotFoundError') {
            throw new Error('未检测到麦克风设备，请连接麦克风后重试')
          } else if (error.name === 'NotReadableError') {
            throw new Error('麦克风正在被其他应用使用，请关闭其他应用后重试')
          }
        }
        throw new Error('无法启动录音，请检查麦克风设备和权限设置')
      }
    },

    pauseRecording: () => {
      if (current?.recorder?.state !== 'recording') return
      current.recorder.pause()
      set({ isPaused: true })
    },

    resumeRecording: () => {
      if (current?.recorder?.state !== 'paused') return
      current.recorder.resume()
      set({ isPaused: false })
    },

    stopRecording: async () => {
      const capture = current
      const recorder = capture?.recorder
      if (!capture || !recorder || recorder.state === 'inactive') return null
      return new Promise<RecordingInput | null>(resolve => {
        capture.finish = resolve
        recorder.stop()
      })
    },
  }
})

export default useRecordingStore
