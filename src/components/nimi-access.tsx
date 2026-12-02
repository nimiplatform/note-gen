'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { NimiAppAccessGate, NimiAppSessionProvider, useNimiAppSession } from '@nimiplatform/kit/auth/app'
import { createDesktopNimiAppSession } from '@nimiplatform/kit/auth/app/desktop'
import { createWebNimiAppSession, type NimiRemoteAppConfig } from '@nimiplatform/kit/auth/app/web'
import type { NimiAppSession } from '@nimiplatform/kit/core/app-session'
import { installNimiShellRuntimeBridge } from '@nimiplatform/kit/shell/renderer/bridge'
import { NimiThemeProvider } from '@nimiplatform/kit/ui'
import { NimiAppChrome } from '@nimiplatform/kit/ui/app-chrome'
import metadata from '../../package.json'
import { AiSettings } from '@/app/core/setting/ai/ai-settings'
import { readNimiModelChoices } from '@/lib/nimi/model-choices'
import useSettingStore from '@/stores/setting'
import { bindNoteGenSession } from '@/lib/nimi/session'

const webConfig = process.env.NEXT_PUBLIC_NOTEGEN_WEB_CONFIG

function UpdateModelChoices({ editing }: { editing: boolean }) {
  const { snapshot } = useNimiAppSession()
  const scope = snapshot.runtime.status === 'connected' ? snapshot.runtime.scope : null
  useEffect(() => {
    if (!scope || editing) return
    let active = true
    void readNimiModelChoices().then(fields => {
      if (active && !scope.signal.aborted) useSettingStore.setState(fields)
    }).catch(error => { if (active && !scope.signal.aborted) console.error('Could not read NoteGen model choices', error) })
    return () => { active = false }
  }, [scope, editing])
  return null
}

export function NimiAccess({ children }: { children: ReactNode }) {
  const [modelSettingsOpen, setModelSettingsOpen] = useState(false)
  const [session, setSession] = useState<NimiAppSession>()
  useEffect(() => {
    let next: NimiAppSession
    if (webConfig) {
      const config: NimiRemoteAppConfig = JSON.parse(webConfig)
      next = createWebNimiAppSession(config)
    } else {
      installNimiShellRuntimeBridge()
      next = createDesktopNimiAppSession()
    }
    const dispose = bindNoteGenSession(next)
    setSession(next)
    void next.start()
    return dispose
  }, [])
  if (!session) return null
  const language = navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en'
  return <NimiThemeProvider accentPack="nimi-accent"><NimiAppSessionProvider session={session}>
    <UpdateModelChoices editing={modelSettingsOpen} />
    <div className="flex h-dvh min-h-0 flex-col">
      {!webConfig && <NimiAppChrome locale={language} metadata={{ name: 'NoteGen', version: metadata.version, license: metadata.license }} />}
      <div className="flex shrink-0 justify-end border-b">
        <button type="button" className="mx-2 rounded px-2 py-1 text-sm hover:bg-muted" onClick={() => {
          setModelSettingsOpen(open => !open)
        }}>{language === 'zh' ? '模型设置' : 'Model settings'}</button>
      </div>
      {modelSettingsOpen && <section aria-labelledby="notegen-models-title" className="mx-auto min-h-0 w-full max-w-3xl flex-1 overflow-y-auto bg-background p-6">
        <header className="mb-4 flex items-center justify-between">
          <h2 id="notegen-models-title" className="text-lg font-semibold">{language === 'zh' ? '模型设置' : 'Model settings'}</h2>
          <button type="button" onClick={() => setModelSettingsOpen(false)}>{language === 'zh' ? '关闭' : 'Close'}</button>
        </header>
        <AiSettings />
      </section>}
      <div className={modelSettingsOpen ? "hidden" : "relative flex min-h-0 flex-1 flex-col overflow-hidden"}>
        {webConfig
          ? <NimiAppAccessGate title="NoteGen" language={language} webApp={{}} retainWebView>{() => children}</NimiAppAccessGate>
          : <NimiAppAccessGate title="NoteGen" language={language}>{() => children}</NimiAppAccessGate>}
      </div>
    </div>
  </NimiAppSessionProvider></NimiThemeProvider>
}
