'use client'
import { useNimiAppSession } from '@nimiplatform/kit/auth/app'
import { AppModelConfigSurface } from '@nimiplatform/kit/features/model-config'

export function AiSettings({ embedded }: { mobile?: boolean; embedded?: boolean }) {
  const { snapshot } = useNimiAppSession()
  if (snapshot.runtime.status !== 'connected') return <p>{navigator.language.startsWith('zh') ? '连接主 PC 后即可选择模型。' : 'Connect to your primary PC to select a model.'}</p>
  return <AppModelConfigSurface scope={snapshot.runtime.scope} appId="io.github.nimiplatform.note-gen"
    capabilityContracts={['text.generate', 'text.embed', 'text.rerank', 'audio.transcribe', 'audio.synthesize']}
    language={navigator.language.startsWith('zh') ? 'zh' : 'en'} contentLayer={embedded ? "popover" : "dialog"} />
}
