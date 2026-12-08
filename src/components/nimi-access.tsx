'use client'

import dynamic from 'next/dynamic'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  getNimiShell,
  waitForNimiShell,
  type NimiAppScope,
  type NimiAppSession,
  type NimiAppSessionSnapshot,
  type NimiShellBootstrap,
  type NimiShellElement,
} from '@nimiplatform/app-shell'
import { AiSettings } from '@/app/core/setting/ai/ai-settings'
import { readNimiModelChoices } from '@/lib/nimi/model-choices'
import { bindNoteGenSession } from '@/lib/nimi/session'
import { NOTEGEN_APP_ID } from '@/lib/nimi/slots'
import useSettingStore from '@/stores/setting'

const isWebCarrier = Boolean(process.env.NEXT_PUBLIC_NOTEGEN_WEB_CONFIG)
const NimiDesktopChrome = isWebCarrier
  ? null
  : dynamic(() => import('./nimi-desktop-chrome'), { ssr: false })

function detectLanguage(): 'zh' | 'en' {
  if (typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh')) {
    return 'zh'
  }
  return 'en'
}

function readDesktopShellBootstrap(): NimiShellBootstrap | null {
  if (typeof __NIMI_APP_SHELL_BOOTSTRAP__ !== 'undefined') {
    return __NIMI_APP_SHELL_BOOTSTRAP__
  }
  const raw = process.env.NEXT_PUBLIC_NIMI_SHELL_BOOTSTRAP
  if (!raw) return null
  try {
    return JSON.parse(raw) as NimiShellBootstrap
  } catch {
    return null
  }
}

function ensureDesktopShellBootstrap(doc: Document): HTMLScriptElement | null {
  if (doc.getElementById('nimi-shell-bootstrap')) return null
  const projected = readDesktopShellBootstrap()
  if (!projected) return null
  const bootstrap: NimiShellBootstrap = {
    ...projected,
    iconUrl: '/app-icon.png',
    introductionUrl: '/apps/note-gen',
  }
  const script = doc.createElement('script')
  script.id = 'nimi-shell-bootstrap'
  script.type = 'application/json'
  script.textContent = JSON.stringify(bootstrap)
  ;(doc.head ?? doc.documentElement).appendChild(script)
  return script
}

function useSessionSnapshot(session: NimiAppSession): NimiAppSessionSnapshot {
  return useSyncExternalStore(
    listener => session.subscribe(listener),
    () => session.getSnapshot(),
    () => session.getSnapshot(),
  )
}

function NoteWorkspace({ children, scope, language }: {
  children: ReactNode
  scope: NimiAppScope | null
  language: 'zh' | 'en'
}) {
  const [modelsOpen, setModelsOpen] = useState(false)
  const [textReady, setTextReady] = useState<boolean>()
  const [slotTick, setSlotTick] = useState(0)
  const zh = language === 'zh'

  useEffect(() => {
    const onSlotChange = () => setSlotTick(tick => tick + 1)
    document.addEventListener('nimi:slot-change', onSlotChange)
    return () => document.removeEventListener('nimi:slot-change', onSlotChange)
  }, [])

  useEffect(() => {
    if (!scope || modelsOpen) return
    let active = true
    void readNimiModelChoices().then(fields => {
      if (active && !scope.signal.aborted) {
        useSettingStore.setState(fields)
        setTextReady(Boolean(fields.editorModel))
      }
    }).catch(error => {
      if (active && !scope.signal.aborted) console.error('Could not read NoteGen model choices', error)
    })
    return () => { active = false }
  }, [scope, modelsOpen, slotTick])

  return (
    <>
      <header className="relative z-30 flex shrink-0 flex-wrap items-center justify-end gap-2 border-b bg-background px-3 py-1 text-sm text-foreground">
        {isWebCarrier && (
          <span className="mr-auto inline-flex items-center gap-2 font-semibold">
            <img src="/app-icon.png" width="24" height="24" alt="" />
            NoteGen
          </span>
        )}
        {!scope && (
          <span role="status" className="mr-auto">
            {zh
              ? '可继续编辑。重新连接主电脑后即可保存笔记和使用 AI。'
              : 'Keep editing. Reconnect your PC to save notes and use AI.'}
          </span>
        )}
        {scope && !modelsOpen && textReady === false && (
          <span className="mr-auto">
            {zh ? '选择文本生成模型即可使用写作助手。' : 'Choose a text model to use the writing assistant.'}
          </span>
        )}
        {scope && <nimi-model-pill slot-id="main" />}
        <button
          type="button"
          aria-expanded={modelsOpen}
          disabled={!scope && !modelsOpen}
          className="rounded px-2 py-1 hover:bg-muted focus-visible:outline disabled:opacity-50"
          onClick={() => setModelsOpen(open => !open)}
        >
          {modelsOpen ? (zh ? '返回笔记' : 'Back to notes') : (zh ? '模型设置' : 'Model settings')}
        </button>
        <nimi-status-pill variant={isWebCarrier ? 'pill' : 'compact'} align="end" />
      </header>
      {modelsOpen && (
        <section
          aria-labelledby="notegen-models-title"
          className="mx-auto min-h-0 w-full max-w-3xl flex-1 overflow-y-auto bg-background p-4 text-foreground sm:p-6"
        >
          <h2 id="notegen-models-title" className="mb-4 text-lg font-semibold">
            {zh ? '模型设置' : 'Model settings'}
          </h2>
          <AiSettings />
        </section>
      )}
      <div className={modelsOpen ? 'hidden' : 'relative flex min-h-0 flex-1 flex-col overflow-hidden'}>
        {children}
      </div>
    </>
  )
}

function ActiveSessionContent({ session, language, children }: {
  session: NimiAppSession
  language: 'zh' | 'en'
  children: ReactNode
}) {
  const snapshot = useSessionSnapshot(session)

  if (isWebCarrier) {
    const viewKey = snapshot.webView?.viewKey
      ?? (snapshot.runtime.status === 'connected' ? snapshot.runtime.scope.viewKey : null)
    const scope = snapshot.runtime.status === 'connected'
      ? snapshot.runtime.scope
      : snapshot.webView?.scope ?? null
    if (snapshot.identity.status !== 'signed-in' || !viewKey) return null
    return <NoteWorkspace key={viewKey} scope={scope} language={language}>{children}</NoteWorkspace>
  }

  const scope = snapshot.identity.status === 'signed-in' && snapshot.runtime.status === 'connected'
    ? snapshot.runtime.scope
    : null
  return (
    <>
      {NimiDesktopChrome && <NimiDesktopChrome language={language} />}
      {scope && <NoteWorkspace key={scope.viewKey} scope={scope} language={language}>{children}</NoteWorkspace>}
    </>
  )
}

export function NimiAccess({ children }: { children: ReactNode }) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [session, setSession] = useState<NimiAppSession | null>(null)
  const [language] = useState<'zh' | 'en'>(detectLanguage)

  useEffect(() => {
    let stopped = false
    const abortController = new AbortController()
    let ownedSession: NimiAppSession | undefined
    let createdShell: NimiShellElement | null = null
    let createdBootstrap: HTMLScriptElement | null = null
    let unbind = () => {}
    let detachHostListener = () => {}

    const initialize = async () => {
      if (process.env.NEXT_PUBLIC_NOTEGEN_WEB_CONFIG) {
        const attachFromHost = (hostShell: NimiShellElement) => {
          const hostSession = hostShell.session
          if (!hostSession || stopped) return false
          unbind()
          unbind = bindNoteGenSession(hostSession)
          setSession(hostSession)
          return true
        }
        const hostShell = getNimiShell()
          ?? await waitForNimiShell({ signal: abortController.signal, timeoutMs: 0 })
        if (stopped) return
        if (!attachFromHost(hostShell)) {
          const onShellEvent = () => {
            if (attachFromHost(hostShell)) detachHostListener()
          }
          hostShell.addEventListener('nimi:ready', onShellEvent)
          hostShell.addEventListener('nimi:state-change', onShellEvent)
          detachHostListener = () => {
            hostShell.removeEventListener('nimi:ready', onShellEvent)
            hostShell.removeEventListener('nimi:state-change', onShellEvent)
          }
        }
        return
      }

      const { createNoteGenDesktopShellSession } = await import('@/components/nimi-desktop-session.desktop')
      if (stopped) return

      createdBootstrap = ensureDesktopShellBootstrap(document)
      const { session: created, shell } = createNoteGenDesktopShellSession(
        NOTEGEN_APP_ID,
        containerRef.current ?? document.body,
      )
      if (stopped) {
        shell.remove()
        created.dispose()
        return
      }
      ownedSession = created
      createdShell = shell

      unbind = bindNoteGenSession(created)
      setSession(created)
      await created.start()
    }

    void initialize().catch(error => {
      if (!stopped) console.error('Could not initialize Nimi App Shell', error)
    })

    return () => {
      stopped = true
      abortController.abort()
      detachHostListener()
      unbind()
      createdShell?.remove()
      createdBootstrap?.remove()
      ownedSession?.dispose()
    }
  }, [language])

  return (
    <div ref={containerRef} className="flex h-dvh min-h-0 flex-col">
      {session ? (
        <ActiveSessionContent session={session} language={language}>
          {children}
        </ActiveSessionContent>
      ) : null}
    </div>
  )
}
