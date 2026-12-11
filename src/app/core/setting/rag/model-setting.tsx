import { Item, ItemGroup, ItemMedia, ItemContent, ItemTitle, ItemDescription, ItemActions } from '@/components/ui/item';
import { useTranslations } from 'next-intl';
import { ModelSelect } from "../components/model-select";
import { ChartScatter, ListOrdered } from "lucide-react";
export function ModelSetting({ kind }: { kind?: 'embedding' | 'reranking' } = {}) {
  const t = useTranslations('settings.defaultModel');
  const modelOptions = [
    {
      title: t('options.embedding.title'),
      desc: t('options.embedding.desc'),
      modelKey: 'embedding',
      icon: <ChartScatter className="size-4" />
    },
    {
      title: t('options.reranking.title'),
      desc: t('options.reranking.desc'),
      modelKey: 'reranking',
      icon: <ListOrdered className="size-4" />
    },
  ];

  return (
    <ItemGroup className="gap-4">
      {
        modelOptions.filter(option => !kind || option.modelKey === kind).map((option) => (
          <Item
            key={option.modelKey}
            className="max-md:grid max-md:grid-cols-[auto_minmax(0,1fr)] max-md:items-start"
            variant="outline"
          >
            <ItemMedia variant="icon">{option.icon}</ItemMedia>
            <ItemContent className="min-w-0">
              <ItemTitle className="max-w-full min-w-0">
                <span className="truncate">{option.title}</span>
              </ItemTitle>
              <ItemDescription>{option.desc}</ItemDescription>
            </ItemContent>
            <ItemActions className="max-md:col-span-2 max-md:w-full">
              <ModelSelect slotId={option.modelKey === 'embedding' ? 'embed' : 'rerank'} />
            </ItemActions>
          </Item>
        ))
      }
    </ItemGroup>
  )
}
