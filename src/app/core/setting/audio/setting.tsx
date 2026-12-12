import { Item, ItemGroup, ItemMedia, ItemContent, ItemTitle, ItemDescription, ItemActions } from '@/components/ui/item';
import { useTranslations } from 'next-intl';
import { ModelSelect } from "../components/model-select";
import { Gauge, Volume2, Mic } from "lucide-react";
import { Slider } from "@/components/ui/slider";
import useSettingStore from "@/stores/setting";
import { ResponsiveSelect } from "@/components/responsive-select";
import type { SpeechMode } from '@/lib/speech/types';
import { SettingSection } from '../components/setting-base'

export function Setting() {
  const t = useTranslations('settings.audio');
  const {
    textToSpeechMode, setTextToSpeechMode,
    speechToTextMode, setSpeechToTextMode,
    readAloudSpeed, setReadAloudSpeed,
  } = useSettingStore();
  const modeOptions: Array<{ value: SpeechMode; label: string }> = [
    { value: 'auto', label: t('mode.auto') },
    { value: 'local', label: t('mode.local') },
    { value: 'model', label: t('mode.model') },
  ];

  return (
    <div className="flex flex-col gap-6">
      <SettingSection title={t('tts.title')} desc={t('tts.desc')}>
        <ItemGroup>
        <Item variant="outline">
          <ItemMedia variant="icon"><Volume2 className="size-4" /></ItemMedia>
          <ItemContent>
            <ItemTitle>{t('mode.title')}</ItemTitle>
            <ItemDescription>{t('tts.modeDesc')}</ItemDescription>
          </ItemContent>
          <ItemActions>
            <ResponsiveSelect
              title={t('mode.title')}
              value={textToSpeechMode}
              onValueChange={value => setTextToSpeechMode(value as SpeechMode)}
              className="w-full sm:w-[180px]"
              options={modeOptions}
            />
          </ItemActions>
        </Item>

        <Item variant="outline">
          <ItemMedia variant="icon"><Volume2 className="size-4" /></ItemMedia>
          <ItemContent>
            <ItemTitle>{t('tts.model.title')}</ItemTitle>
            <ItemDescription>{t('tts.model.desc')}</ItemDescription>
          </ItemContent>
          <ItemActions>
            <ModelSelect slotId="speech" />
          </ItemActions>
        </Item>

          <Item variant="outline">
            <ItemMedia variant="icon"><Gauge className="size-4" /></ItemMedia>
            <ItemContent>
              <ItemTitle>{t('tts.speed.title')}</ItemTitle>
              <ItemDescription>{t('tts.speed.desc')}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <div className="flex items-center gap-4">
                <Slider
                  aria-label={t('tts.speed.title')}
                  value={[readAloudSpeed]}
                  onValueChange={([speed]) => setReadAloudSpeed(speed)}
                  min={0.5}
                  max={2}
                  step={0.1}
                  className="w-full sm:w-[180px]"
                />
                <span className="text-zinc-500 w-10">{readAloudSpeed}x</span>
              </div>
            </ItemActions>
          </Item>
        </ItemGroup>
      </SettingSection>

      <SettingSection title={t('stt.title')} desc={t('stt.desc')}>
        <ItemGroup>
        <Item variant="outline">
          <ItemMedia variant="icon"><Mic className="size-4" /></ItemMedia>
          <ItemContent>
            <ItemTitle>{t('mode.title')}</ItemTitle>
            <ItemDescription>{t('stt.modeDesc')}</ItemDescription>
          </ItemContent>
          <ItemActions>
            <ResponsiveSelect
              title={t('mode.title')}
              value={speechToTextMode}
              onValueChange={value => setSpeechToTextMode(value === 'model' ? 'model' : 'local')}
              className="w-full sm:w-[180px]"
              options={[
                { value: 'local', label: t('stt.localOnly') },
                { value: 'model', label: t('stt.selectedModel') },
              ]}
            />
          </ItemActions>
        </Item>
        <Item variant="outline">
          <ItemMedia variant="icon"><Mic className="size-4" /></ItemMedia>
          <ItemContent>
            <ItemTitle>{t('stt.model.title')}</ItemTitle>
            <ItemDescription>{t('stt.model.desc')}</ItemDescription>
          </ItemContent>
          <ItemActions>
            <ModelSelect slotId="transcribe" />
          </ItemActions>
        </Item>
        </ItemGroup>
      </SettingSection>
    </div>
  )
}
