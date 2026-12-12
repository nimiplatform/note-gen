import { fetchAiDesc, fetchAiDescByImage } from '@/lib/ai/description'
import { getAISettings } from '@/lib/ai/utils'
import { recognizeImageBlob } from '@/lib/ocr'

export type ImageRecognitionStage = 'vlm' | 'ocr' | 'description'

export interface ImageRecognitionResult {
  content: string
  desc: string
  method: 'vlm' | 'ocr' | 'none'
}

interface RecognizeImageOptions {
  base64?: string | null
  prompt?: string
  maxTokens?: number
  localTextOnly?: boolean
  shouldGenerateDescription?: boolean
  onProgress?: (stage: ImageRecognitionStage) => void
}

async function tryRecognizeWithVlm(
  base64: string,
  prompt?: string,
  maxTokens?: number
): Promise<string | null> {
  const content = await fetchAiDescByImage(base64, prompt, maxTokens)
  return content?.trim() ? content : null
}

async function recognizeWithOcr(
  image?: string | null,
  shouldGenerateDescription = false,
  onProgress?: (stage: ImageRecognitionStage) => void
): Promise<ImageRecognitionResult> {
  if (!image?.startsWith('data:image/')) {
    return {
      content: '',
      desc: '',
      method: 'none',
    }
  }

  onProgress?.('ocr')
  const blob = await fetch(image).then(response => response.blob())
  const content = await recognizeImageBlob(blob)
  if (!content.trim()) return { content: '', desc: '', method: 'none' }
  let desc = content

  if (shouldGenerateDescription) {
    onProgress?.('description')
    desc = await fetchAiDesc(content) || content
  }

  return {
    content,
    desc,
    method: 'ocr',
  }
}

export async function recognizeImageWithFallback({
  base64,
  prompt,
  maxTokens,
  localTextOnly = false,
  shouldGenerateDescription = false,
  onProgress,
}: RecognizeImageOptions): Promise<ImageRecognitionResult> {
  if (localTextOnly) return recognizeWithOcr(base64, false, onProgress)

  try {
    const vlmConfig = base64 ? await getAISettings('imageMethodModel') : undefined
    if (base64 && vlmConfig?.model) {
      onProgress?.('vlm')
      const content = await tryRecognizeWithVlm(base64, prompt, maxTokens)

      if (content) {
        return {
          content,
          desc: content,
          method: 'vlm',
        }
      }
    }
  } catch (error) {
    console.warn('VLM image recognition failed, falling back to OCR:', error)
  }

  return recognizeWithOcr(base64, shouldGenerateDescription, onProgress)
}
