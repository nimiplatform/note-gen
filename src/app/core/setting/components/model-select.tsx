'use client'

import { useTranslations } from 'next-intl'
import { getNimiShell } from '@nimiplatform/app-shell'
import { Button } from '@/components/ui/button'
import type { NoteGenSlotId } from '@/lib/nimi/slots'
import { useSettingsDialogStore } from '@/stores/settings-dialog'

export function ModelSelect({ slotId }: { slotId: NoteGenSlotId }) {
  const t = useTranslations('initialSetup.model')

  function choose() {
    const { open, closeSettings } = useSettingsDialogStore.getState()
    if (open) closeSettings()
    getNimiShell()?.openCenter({ section: 'models', slotId })
  }

  return <Button type="button" variant="outline" size="sm" onClick={choose}>{t('chatAction')}</Button>
}
