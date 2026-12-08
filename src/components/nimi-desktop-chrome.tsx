'use client'

import { useTheme } from 'next-themes'
import { NimiThemeProvider } from '@nimiplatform/kit/ui'
import { NimiAppChrome } from '@nimiplatform/kit/ui/app-chrome'
import metadata from '../../package.json'

export default function NimiDesktopChrome({ language }: { language: 'zh' | 'en' }) {
  const { resolvedTheme } = useTheme()
  return (
    <NimiThemeProvider scheme={resolvedTheme === 'dark' ? 'dark' : 'light'}>
      <NimiAppChrome
        locale={language}
        metadata={{ name: 'NoteGen', version: metadata.version, license: metadata.license }}
      />
    </NimiThemeProvider>
  )
}
