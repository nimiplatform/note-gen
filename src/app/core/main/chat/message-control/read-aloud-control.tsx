import { TooltipButton } from "@/components/tooltip-button"
import { Chat } from "@/db/chats"
import { Volume2, VolumeX, Loader2 } from "lucide-react"
import { useTranslations } from "next-intl"
import { useState } from "react"
import { textToSpeechAndPlay, stopCurrentAudio } from "@/lib/audio"
import useSettingStore from "@/stores/setting"

interface ReadAloudControlProps {
  chat: Chat
  translatedContent?: string
}

export function ReadAloudControl({ chat, translatedContent }: ReadAloudControlProps) {
  const t = useTranslations()
  const [isPlaying, setIsPlaying] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  
  // 处理朗读/停止
  async function handleTextToSpeech() {
    // 如果正在播放，则停止播放
    if (isPlaying) {
      stopCurrentAudio()
      setIsPlaying(false)
      setIsLoading(false)
      return
    }
    
    // 如果正在加载或没有内容，则返回
    if (!chat.content || isLoading) return
    
    setIsLoading(true)
    
    try {
      // 使用翻译后的内容或原始内容
      let textToRead = translatedContent || chat.content
      
      // 清理多余的空白字符
      textToRead = textToRead.trim()
      
      if (!textToRead) {
        console.warn('朗读内容为空')
        return
      }
      
      const speed = useSettingStore.getState().readAloudSpeed
      await textToSpeechAndPlay(textToRead, undefined, speed, (playing: boolean) => {
        setIsPlaying(playing)
        if (playing) {
          setIsLoading(false) // 开始播放时清除loading状态
        }
      })
    } catch (error) {
      console.error('朗读失败:', error)
      setIsPlaying(false)
    } finally {
      setIsLoading(false)
    }
  }

  if (chat.type !== 'chat') {
    return null
  }

  return (
    <>
      <TooltipButton
        icon={
          isLoading ? (
            <Loader2 className="animate-spin" />
          ) : isPlaying ? (
            <VolumeX />
          ) : (
            <Volume2 />
          )
        }
        tooltipText={
          isLoading ? t('record.chat.messageControl.loading') : 
          isPlaying ? t('record.chat.messageControl.stop') : 
          t('record.chat.messageControl.readAloud')
        }
        onClick={handleTextToSpeech}
        variant="ghost"
        size="icon-xs" buttonClassName="[&_svg:not([class*='size-'])]:size-3.5"
        disabled={isLoading}
      />
    </>
  )
}
