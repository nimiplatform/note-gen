import { insertMark } from "@/db/marks"
import useMarkStore from "@/stores/mark"
import useSettingStore from "@/stores/setting"
import useRecordingStore from "@/stores/recording"
import { Mic } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useTranslations } from 'next-intl'
import { toast } from '@/hooks/use-toast'
import { transcribeRecording } from '@/lib/audio'
import { createRecordMedia } from '@/lib/nimi/record-media'
import { useRef } from 'react'
import { convertToWav } from '@/lib/audio-converter'
import { useEffect } from 'react'
import emitter from '@/lib/emitter'
import { useRecordCompletion } from './use-record-completion'
import { getDefaultRecordSaveTagId } from '@/lib/record-save-target'

export function ControlRecording() {
  const t = useTranslations();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastClickTime = useRef<number>(0);
  const clickTimer = useRef<NodeJS.Timeout | null>(null);
  const completeRecord = useRecordCompletion();

  const { addQueue, removeQueue } = useMarkStore()
  
  // 大模型录音
  const {
    isRecording,
    recordingDuration,
    startRecording,
    stopRecording,
    cancelRecording,
  } = useRecordingStore()
  
  // 监听快捷键
  useEffect(() => {
    const handleToggleRecording = () => {
      if (useRecordingStore.getState().isRecording) {
        void handleStop()
      } else {
        void handleStart()
      }
    }
    
    emitter.on('toolbar-shortcut-recording', handleToggleRecording)
    return () => {
      emitter.off('toolbar-shortcut-recording', handleToggleRecording)
    }
  })

  // 格式化录音时长
  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }
  
  // 开始录音
  const handleStart = async () => {
    try {
      await startRecording()
    } catch (error) {
      cancelRecording()
      toast({
        title: t('recording.error'),
        description: error instanceof Error ? error.message : t('recording.startError'),
        variant: 'destructive'
      })
    }
  }
  
  // 停止录音
  const handleStop = async () => {
    try {
      const audioBlob = await stopRecording()
      if (!audioBlob) {
        throw new Error(t('recording.noAudioData'))
      }
      
      // 转换为 WAV 格式
      const wavBlob = await convertToWav(audioBlob)
      
      // 创建队列ID
      const queueId = `recording-${Date.now()}`
      const tagId = await getDefaultRecordSaveTagId()
      
      // 添加到队列中显示识别中的状态
      addQueue({
        queueId,
        tagId,
        type: 'recording',
        progress: t('recording.processing'),
        startTime: Date.now()
      })

      // 后台异步识别（使用转换后的 WAV）
      processTranscription(wavBlob, queueId, tagId)
      
    } catch (error) {
      console.error('停止录音失败:', error)
      toast({
        title: t('recording.error'),
        description: error instanceof Error ? error.message : t('recording.startError'),
        variant: 'destructive'
      })
    }
  }
  
  // 保存音频文件到本地
  const saveAudioFile = async (audioBlob: Blob): Promise<string> => {
    const id = crypto.randomUUID()
    // 根据 MIME 类型确定文件扩展名
    const extension = audioBlob.type.includes('wav') ? 'wav' :
                      audioBlob.type.includes('mpeg') || audioBlob.type.includes('mp3') ? 'mp3' :
                      audioBlob.type.includes('mp4') || audioBlob.type.includes('m4a') ? 'mp4' : 
                      audioBlob.type.includes('webm') ? 'webm' : 
                      audioBlob.type.includes('ogg') ? 'ogg' :
                      audioBlob.type.includes('flac') ? 'flac' :
                      audioBlob.type.includes('aac') ? 'aac' : 'webm'
    const filename = `recording_${id}.${extension}`
    const filePath = 'recordings/' + filename
    await createRecordMedia(filePath, new Uint8Array(await audioBlob.arrayBuffer()))
    return filePath
  }
  
  // 后台处理识别
  const processTranscription = async (
    audioBlob: Blob,
    queueId: string,
    tagId: number,
  ) => {
    try {
      // 先验证 Blob 是否有效
      if (!audioBlob || audioBlob.size === 0) {
        throw new Error('音频数据为空')
      }
      
      // 保存音频文件
      const audioPath = await saveAudioFile(audioBlob)
      
      const { sttModel } = useSettingStore.getState()
      let transcription = ''
      if (sttModel) {
        try {
          transcription = await transcribeRecording(audioBlob)
        } catch {
          toast({ title: t('recording.transcriptionError'), description: t('recording.pendingTranscription') })
        }
      }
      const result = await insertMark({
        tagId,
        type: 'recording',
        desc: transcription.trim().slice(0, 100) || t(sttModel ? 'recording.pendingTranscription' : 'recording.pendingModelConfiguration'),
        content: transcription,
        url: audioPath,
      })
      const markId = Number(result.lastInsertId || 0) || null
      
      // 移除队列
      removeQueue(queueId)

      await completeRecord({
        markId,
        tagId,
        typeLabel: t('record.mark.type.recording'),
      })
      
      // 录制结束后不再显示提示
    } catch (error) {
      console.error('识别失败:', error)
      
      // 移除队列
      removeQueue(queueId)
      
      toast({
        title: t('recording.error'),
        description: error instanceof Error ? error.message : t('recording.transcriptionError'),
        variant: 'destructive'
      })
    }
  }
  
  const handleFileInputChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return

    try {
      // 创建队列ID
      const queueId = `recording-${Date.now()}`
      const tagId = await getDefaultRecordSaveTagId()
      
      // 添加到队列中显示识别中的状态
      addQueue({
        queueId,
        tagId,
        type: 'recording',
        progress: t('recording.processing'),
        startTime: Date.now()
      })
      
      // 后台异步识别（File 对象就是 Blob，直接传递）
      processTranscription(file, queueId, tagId)
      
      // 重置 input
      event.target.value = ''
    } catch (error) {
      console.error('文件处理失败:', error)
      toast({
        title: t('recording.error'),
        description: error instanceof Error ? error.message : '文件处理失败',
        variant: 'destructive'
      })
    }
  }

  // 处理点击事件（单击录音，双击选择文件）
  const handleClick = () => {
    const now = Date.now()
    const timeSinceLastClick = now - lastClickTime.current
    
    // 双击判定：300ms内的第二次点击
    if (timeSinceLastClick < 300 && timeSinceLastClick > 0) {
      // 双击：取消单击的延迟执行，直接选择文件
      if (clickTimer.current) {
        clearTimeout(clickTimer.current)
        clickTimer.current = null
      }
      lastClickTime.current = 0 // 重置，避免三连击
      fileInputRef.current?.click()
    } else {
      // 单击：延迟执行，等待可能的第二次点击
      lastClickTime.current = now
      
      // 清除之前的定时器
      if (clickTimer.current) {
        clearTimeout(clickTimer.current)
      }
      
      // 延迟300ms执行单击操作，如果期间有第二次点击则会被取消
      clickTimer.current = setTimeout(() => {
        if (isRecording) {
          void handleStop()
        } else {
          void handleStart()
        }
        clickTimer.current = null
      }, 300)
    }
  }
  
  // 生成tooltip文本
  const getTooltipText = () => {
    if (isRecording) {
      return `${t('recording.recording')} ${formatDuration(recordingDuration)}`
    }
    return `${t('record.mark.type.recording')} (${t('recording.doubleClickToSelectFile')})`
  }

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac,.wma,.webm"
        onChange={handleFileInputChange}
        className="hidden"
      />
      <Tooltip>
        <TooltipTrigger asChild>
        <Button 
          variant="ghost" 
          size="icon"
          onClick={handleClick}
          className={`relative ${isRecording ? 'text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950' : ''}`}
        >
          <Mic className="size-4" />
          {isRecording && (
            <span className="absolute top-1 right-1 flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500"></span>
            </span>
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        <p>{getTooltipText()}</p>
      </TooltipContent>
      </Tooltip>
    </>
  )
}
