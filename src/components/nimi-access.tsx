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
import { readNimiModelChoices } from '@/lib/nimi/model-choices'
import { bindNoteGenSession } from '@/lib/nimi/session'
import { NOTEGEN_APP_ID } from '@/lib/nimi/slots'
import { useTheme } from 'next-themes'
import { useI18n } from '@/hooks/useI18n'
import useSettingStore from '@/stores/setting'

const chineseSlotLabels: Record<string, string> = {
  main: '写作与对话',
  embed: '文本嵌入',
  rerank: '搜索结果重排',
  transcribe: '语音转写',
  ocr: '图片文字识别',
  speech: '语音合成',
}

const isWebCarrier = Boolean(process.env.NEXT_PUBLIC_NOTEGEN_WEB_CONFIG)
const NimiDesktopChrome = isWebCarrier
  ? null
  : dynamic(() => import('./nimi-desktop-chrome'), { ssr: false })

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
  useEffect(() => {
    const refresh = () => {
      useSettingStore.setState(readNimiModelChoices(scope && !scope.signal.aborted ? getNimiShell() : null))
    }
    refresh()
    document.addEventListener('nimi:slot-change', refresh)
    return () => {
      document.removeEventListener('nimi:slot-change', refresh)
      useSettingStore.setState(readNimiModelChoices(null))
    }
  }, [scope])

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {!scope && (
        <p role="status" className="border-b px-3 py-1 text-sm">
          {language === 'zh'
            ? '可继续编辑。重新连接主电脑后即可保存笔记和使用 AI。'
            : 'Keep editing. Reconnect your PC to save notes and use AI.'}
        </p>
      )}
      {children}
    </div>
  )
}

function ActiveSessionContent({ session, language, children }: {
  session: NimiAppSession
  language: 'zh' | 'en'
  children: ReactNode
}) {
  const snapshot = useSessionSnapshot(session)

  useEffect(() => {
    const shell = getNimiShell()
    const slots = shell?.bootstrap.aiSlots
    if (!shell || !slots) return
    shell.setDeclaredSlots(language === 'zh'
      ? slots.map(slot => ({ ...slot, label: chineseSlotLabels[slot.slotId] ?? slot.label }))
      : slots)
  }, [session, language])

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
  const { currentLocale } = useI18n()
  const language = currentLocale.startsWith('zh') ? 'zh' : 'en'
  const { resolvedTheme } = useTheme()

  useEffect(() => {
    document.documentElement.lang = currentLocale
  }, [currentLocale])

  useEffect(() => {
    if (resolvedTheme) document.documentElement.dataset.nimiScheme = resolvedTheme
  }, [resolvedTheme])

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
        abortController.signal,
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
  }, [])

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
