'use client';
import { SettingType } from "../components/setting-base";
import { Setting } from "../audio/setting";
import { Volume2 } from "lucide-react"
import { useTranslations } from "next-intl";

export default function ReadAloudPage() {
  const t = useTranslations('settings.audio');

  return <SettingType id="readAloud" icon={<Volume2 />} title={t('title')} desc={t('desc')}>
    <Setting />
  </SettingType>
}
