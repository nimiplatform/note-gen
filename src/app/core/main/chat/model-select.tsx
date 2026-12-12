'use client'

import { getNimiShell } from '@nimiplatform/app-shell'
import { BotMessageSquare, BotOff } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import useChatStore from '@/stores/chat'
import useSettingStore from '@/stores/setting'
import { ChatToolItem } from './chat-tool-item'

export function ModelSelect({ display }: { display: 'status' | 'panel' }) {
  const t = useTranslations('record.chat.input.modelSelect')
  const tools = useTranslations('record.chat.input.toolsMenu.model')
  const selected = useSettingStore(state => state.aiModelList[0]?.model)
  const active = useChatStore(state => state.loading || state.agentState.isRunning ? state.agentState.activeModelName : null)
  const name = selected || t('noModel')
  const label = active && active !== selected ? active + ' → ' + name : name
  const Icon = selected ? BotMessageSquare : BotOff
  const choose = () => getNimiShell()?.openCenter({ section: 'models', slotId: 'main' })

  if (display === 'panel') {
    return <ChatToolItem icon={Icon} title={tools('title')} description={tools('description')} value={label} onClick={choose} />
  }

  return (
    <Button variant="ghost" size="xs" className="h-5 min-w-0 max-w-80 gap-1 px-1 text-xs font-normal text-muted-foreground"
      onClick={choose} aria-label={t('tooltip')} title={label}>
      <Icon data-icon="inline-start" />
      <span className="truncate">{label}</span>
    </Button>
  )
}
