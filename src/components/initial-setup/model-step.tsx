'use client'

import { useTranslations } from 'next-intl'
import { AiSettings } from '@/app/core/setting/ai/ai-settings'
import { SetupStepActions, type SetupStepProps } from './setup-step-actions'

export function SetupModelStep({ onNext, onBack, mobile }: SetupStepProps) {
  const t = useTranslations('initialSetup')
  return <div className="space-y-4">
    <AiSettings mobile={mobile} embedded />
    <SetupStepActions onBack={onBack} nextLabel={t('model.save')} onNext={onNext} />
  </div>
}
