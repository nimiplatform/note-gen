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
  type NimiShellEvents,
} from '@nimiplatform/app-shell'
import { ensureNoteGenLifecycleHandlersRegistered } from '@/lib/nimi/account-reset'
import { readNimiModelChoices } from '@/lib/nimi/model-choices'
import { bindNoteGenSession } from '@/lib/nimi/session'
import {
  INITIAL_SHELL_VIEW_STATE,
  isRevocationSnapshot,
  reconcileSnapshotState,
  reduceScopeChange,
  resolveStableViewKey,
  resolveWebCarrierMode,
  type NoteGenShellViewState,
} from '@/lib/nimi/session-lifecycle'
import { NOTEGEN_APP_ID } from '@/lib/nimi/slots'
import { abortWorkspaceTasks, resetPrivateAccountState } from '@/lib/nimi/workspace-tasks'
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
const WebGuestMarkdownWorkspace = isWebCarrier
  ? dynamic(() => import('./web-guest-markdown').then(module => module.WebGuestMarkdownWorkspace), { ssr: false })
  : null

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

function NoteWorkspace({ children, scope }: {
  children: ReactNode
  scope: NimiAppScope | null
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
      {children}
    </div>
  )
}

function ActiveSessionContent({ session, shell, language, children }: {
  session: NimiAppSession
  shell: NimiShellElement | null
  language: 'zh' | 'en'
  children: ReactNode
}) {
  const snapshot = useSessionSnapshot(session)
  const [viewState, setViewState] = useState<NoteGenShellViewState>(() => (
    reconcileSnapshotState(INITIAL_SHELL_VIEW_STATE, session.getSnapshot()).state
  ))
  const viewStateRef = useRef<NoteGenShellViewState>(viewState)
  viewStateRef.current = viewState

  useEffect(() => {
    const targetShell = shell ?? getNimiShell()
    const slots = targetShell?.bootstrap.aiSlots
    if (!targetShell || !slots) return
    targetShell.setDeclaredSlots(language === 'zh'
      ? slots.map(slot => ({ ...slot, label: chineseSlotLabels[slot.slotId] ?? slot.label }))
      : slots)
  }, [session, shell, language])

  useEffect(() => {
    const targetShell = shell ?? getNimiShell()
    if (!targetShell) return
    const applyState = (
      transition: ReturnType<typeof reduceScopeChange>,
      reason: string,
    ) => {
      const changed = transition.state.activeViewKey !== viewStateRef.current.activeViewKey
        || transition.state.revokedLocked !== viewStateRef.current.revokedLocked
        || transition.state.hasAuthenticatedSession !== viewStateRef.current.hasAuthenticatedSession
      if (changed) {
        viewStateRef.current = transition.state
        setViewState(transition.state)
      }
      if (transition.shouldClearPrivateState) {
        resetPrivateAccountState(reason)
      } else if (transition.shouldAbortInFlightTasks) {
        abortWorkspaceTasks(reason)
      }
    }
    const onScopeChange = (event: NimiShellEvents['nimi:scope-change']) => {
      applyState(
        reduceScopeChange(viewStateRef.current, event.detail, targetShell.snapshot),
        event.detail.reason,
      )
    }
    const onStateChange = (event: NimiShellEvents['nimi:state-change']) => {
      applyState(
        reconcileSnapshotState(viewStateRef.current, event.detail.snapshot),
        'state-change',
      )
    }
    targetShell.addEventListener('nimi:scope-change', onScopeChange)
    targetShell.addEventListener('nimi:state-change', onStateChange)
    return () => {
      targetShell.removeEventListener('nimi:scope-change', onScopeChange)
      targetShell.removeEventListener('nimi:state-change', onStateChange)
    }
  }, [shell])

  useEffect(() => {
    const transition = reconcileSnapshotState(viewStateRef.current, snapshot)
    const changed = transition.state.activeViewKey !== viewStateRef.current.activeViewKey
      || transition.state.revokedLocked !== viewStateRef.current.revokedLocked
      || transition.state.hasAuthenticatedSession !== viewStateRef.current.hasAuthenticatedSession
    if (changed) {
      viewStateRef.current = transition.state
      setViewState(transition.state)
    }
    if (transition.shouldClearPrivateState) {
      resetPrivateAccountState('snapshot-reconcile')
    } else if (transition.shouldAbortInFlightTasks) {
      abortWorkspaceTasks('snapshot-reconcile')
    }
  }, [snapshot])

  const effectiveViewState = reconcileSnapshotState(viewState, snapshot).state

  if (isWebCarrier) {
    const mode = resolveWebCarrierMode(snapshot, effectiveViewState)
    if (mode === 'workspace' && effectiveViewState.activeViewKey) {
      const scope = snapshot.runtime.status === 'connected'
        ? snapshot.runtime.scope
        : snapshot.webView?.scope ?? null
      return <NoteWorkspace key={effectiveViewState.activeViewKey} scope={scope}>{children}</NoteWorkspace>
    }
    if (mode === 'guest' && WebGuestMarkdownWorkspace) {
      return <WebGuestMarkdownWorkspace key="guest" language={language} />
    }
    return null
  }

  const scope = snapshot.identity.status === 'signed-in' && snapshot.runtime.status === 'connected'
    ? snapshot.runtime.scope
    : null
  const desktopViewKey = effectiveViewState.activeViewKey ?? resolveStableViewKey({ snapshot, scope })
  return (
    <>
      {NimiDesktopChrome && <NimiDesktopChrome language={language} />}
      {scope && desktopViewKey && !effectiveViewState.revokedLocked && !isRevocationSnapshot(snapshot) && (
        <NoteWorkspace key={desktopViewKey} scope={scope}>{children}</NoteWorkspace>
      )}
    </>
  )
}

export function NimiAccess({ children }: { children: ReactNode }) {
  const [binding, setBinding] = useState<{ session: NimiAppSession; shell: NimiShellElement | null } | null>(null)
  const { currentLocale } = useI18n()
  const language = currentLocale.startsWith('zh') ? 'zh' : 'en'
  const { resolvedTheme } = useTheme()

  useEffect(() => {
    ensureNoteGenLifecycleHandlersRegistered()
  }, [])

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
          setBinding({ session: hostSession, shell: hostShell })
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
        document.body,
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
      setBinding({ session: created, shell })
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
    <div className="flex h-dvh min-h-0 flex-col">
      {binding ? (
        <ActiveSessionContent session={binding.session} shell={binding.shell} language={language}>
          {children}
        </ActiveSessionContent>
      ) : null}
    </div>
  )
}
