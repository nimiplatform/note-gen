import { ScanText } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item'
import { ModelSelect } from '../components/model-select'

export function OcrSetting() {
  const t = useTranslations('settings.imageMethod.ocr')
  return (
    <Item variant="outline">
      <ItemMedia variant="icon"><ScanText className="size-4" /></ItemMedia>
      <ItemContent>
        <ItemTitle>{t('title')}</ItemTitle>
        <ItemDescription>{t('desc')}</ItemDescription>
      </ItemContent>
      <ItemActions><ModelSelect slotId="ocr" /></ItemActions>
    </Item>
  )
}
