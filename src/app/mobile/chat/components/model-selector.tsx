'use client'

import { DrawerClose } from '@/components/ui/drawer'
import { getNimiShell } from '@nimiplatform/app-shell'
import { BotMessageSquare } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { ChatToolItem } from '@/app/core/main/chat/chat-tool-item'
import useSettingStore from '@/stores/setting'

export function ModelSelector() {
  const t = useTranslations('record.chat.input.toolsMenu.model')
  const selected = useSettingStore(state => state.aiModelList[0]?.model)
  return (
    <DrawerClose asChild>
      <ChatToolItem icon={BotMessageSquare} title={t('title')} description={t('description')} value={selected}
        onClick={() => getNimiShell()?.openCenter({ section: 'models', slotId: 'main' })} />
    </DrawerClose>
  )
}
