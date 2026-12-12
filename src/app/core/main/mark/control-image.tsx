import { TooltipButton } from "@/components/tooltip-button"
import { insertMark, Mark } from "@/db/marks"
import { useTranslations } from 'next-intl'
import { recognizeImageWithFallback } from "@/lib/image-recognition"
import useMarkStore from "@/stores/mark"
import { createRecordMedia, recordImageDataUrl, recordImageType } from '@/lib/nimi/record-media'
import { ImagePlus, ScanText } from "lucide-react"
import useSettingStore from "@/stores/setting"
import { v4 as uuid } from 'uuid'
import { uploadImage } from "@/lib/imageHosting"
import { useRef, useEffect } from 'react'
import emitter from '@/lib/emitter'
import { toast } from '@/hooks/use-toast'
import { useRecordCompletion } from './use-record-completion'
import { getImageRecognitionProgressText } from "@/lib/image-recognition-progress"
import { getDefaultRecordSaveTagId } from '@/lib/record-save-target'

function getPathExtension(path: string) {
  const cleanPath = path.split(/[?#]/)[0] || ''
  const filename = cleanPath.split('/').pop() || ''
  const dotIndex = filename.lastIndexOf('.')

  if (dotIndex < 0) {
    return null
  }

  return normalizeImageExtension(filename.slice(dotIndex + 1))
}

function normalizeImageExtension(extension: string | null | undefined) {
  const normalized = extension?.trim().toLowerCase()

  switch (normalized) {
  case 'jpeg':
    return 'jpg'
  case 'png':
  case 'jpg':
  case 'gif':
  case 'webp':
  case 'svg':
  case 'bmp':
  case 'ico':
    return normalized
  default:
    return null
  }
}

function detectImageExtension(bytes: Uint8Array) {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png'
  }

  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpg'
  }

  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'gif'
  }

  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp'
  }

  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'bmp'
  }

  if (bytes.length >= 4 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) {
    return 'ico'
  }

  const textHead = new TextDecoder().decode(bytes.slice(0, 256)).trimStart().toLowerCase()
  if (textHead.startsWith('<svg') || (textHead.startsWith('<?xml') && textHead.includes('<svg'))) {
    return 'svg'
  }

  return null
}

function getImageExtension(path: string, bytes: Uint8Array) {
  return detectImageExtension(bytes) || getPathExtension(path) || 'jpg'
}

export function ControlImage({ kind = 'image' }: { kind?: 'image' | 'scan' }) {
  const t = useTranslations()
  const { primaryModel, enableImageRecognition } = useSettingStore()
  const { addQueue, setQueue, removeQueue } = useMarkStore()
  const fileInput = useRef<HTMLInputElement>(null)
  const completeRecord = useRecordCompletion()
  const screenshot = kind === 'scan'

  useEffect(() => {
    const shortcut = screenshot ? 'toolbar-shortcut-scan' : 'toolbar-shortcut-image'
    const select = () => fileInput.current?.click()
    emitter.on(shortcut, select)
    return () => { emitter.off(shortcut, select) }
  }, [screenshot])

  async function addPicture(file: File) {
    const queueId = uuid()
    try {
      const tagId = await getDefaultRecordSaveTagId()
      addQueue({ queueId, tagId, progress: t('record.mark.progress.cacheImage'), type: kind, startTime: Date.now() })
      const bytes = new Uint8Array(await file.arrayBuffer())
      const name = queueId + '.' + getImageExtension(file.name, bytes)
      const mime = recordImageType(name)
      const path = (screenshot ? 'screenshot/' : 'image/') + name

      const mark: Partial<Mark> = { type: kind, url: name, tagId, content: '', desc: '' }
      if (enableImageRecognition) {
        try {
          const result = await recognizeImageWithFallback({
            base64: recordImageDataUrl(name, bytes),
            localTextOnly: screenshot,
            shouldGenerateDescription: Boolean(primaryModel),
            onProgress: stage => setQueue(queueId, { progress: getImageRecognitionProgressText(t, stage) }),
          })
          mark.content = result.content
          mark.desc = result.desc
          if (screenshot && result.method === 'none') toast({ title: t('record.capture.noLocalText') })
        } catch {
          toast({ title: t('record.capture.recognitionUnavailable') })
        }
      }

      if (!screenshot) {
        try {
          const url = await uploadImage(new File([bytes], name, { type: mime }))
          if (url) mark.url = url
        } catch {
          toast({
            title: t('record.capture.imageUploadFallback'),
            description: t('record.capture.imageUploadFallbackDescription'),
          })
        }
      }
      setQueue(queueId, { progress: t('record.mark.progress.save') })
      const result = await insertMark(mark, mark.url === name ? () => createRecordMedia(path, bytes) : undefined)
      await completeRecord({
        markId: Number(result.lastInsertId) || null,
        tagId,
        typeLabel: t(screenshot ? 'record.mark.type.screenshot' : 'record.mark.type.image'),
      })
    } catch (error) {
      toast({ title: t('common.error'), description: error instanceof Error ? error.message : t('common.error'), variant: 'destructive' })
    } finally {
      removeQueue(queueId)
    }
  }

  async function handleSelection(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    for (const file of files) await addPicture(file)
  }

  return (
    <>
      <input
        ref={fileInput}
        type="file"
        accept={screenshot ? 'image/png,image/jpeg,image/webp,image/gif' : 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,image/bmp,.ico'}
        multiple
        onChange={handleSelection}
        className="hidden"
      />
      <TooltipButton
        icon={screenshot ? <ScanText /> : <ImagePlus />}
        tooltipText={t(screenshot ? 'record.capture.importScreenshot' : 'record.mark.type.image')}
        onClick={() => fileInput.current?.click()}
      />
    </>
  )
}
