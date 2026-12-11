'use client'

import { BotMessageSquare } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { SettingType } from '../components/setting-base'
import { ModelSelect } from '../components/model-select'

export default function AiPage() {
  const t = useTranslations('settings.ai')
  return (
    <SettingType id="ai" icon={<BotMessageSquare />} title={t('title')} desc={t('desc')}>
      <div><ModelSelect slotId="main" /></div>
    </SettingType>
  )
}
