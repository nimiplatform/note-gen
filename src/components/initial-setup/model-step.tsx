'use client'

import { useTranslations } from 'next-intl'
import { ModelSelect } from '@/app/core/setting/components/model-select'
import { SetupStepActions, type SetupStepProps } from './setup-step-actions'

export function SetupModelStep({ onNext, onBack }: SetupStepProps) {
  const t = useTranslations('initialSetup')
  return <div className="space-y-4">
    <ModelSelect slotId="main" />
    <SetupStepActions onBack={onBack} nextLabel={t('model.save')} onNext={onNext} />
  </div>
}
