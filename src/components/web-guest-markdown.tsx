'use client'

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import {
  Check,
  Columns2,
  Copy,
  Download,
  Eye,
  FilePlus2,
  FolderOpen,
  PenLine,
  Sparkles,
  Upload,
} from 'lucide-react'
import { getNimiShell, isNimiConnectionRequiredResult, requireNimiRuntime } from '@nimiplatform/app-shell'
import { StreamdownRenderer } from '@/components/markdown/streamdown-renderer'
import { Button } from '@/components/ui/button'
import {
  createGuestMarkdownDownloadPayload,
  DEFAULT_GUEST_FILENAME,
  DEFAULT_GUEST_MARKDOWN_CONTENT,
  loadGuestMarkdownDraft,
  normalizeGuestMarkdownFilename,
  saveGuestMarkdownDraft,
  type GuestMarkdownDraft,
} from '@/lib/nimi/guest-draft'
import { NOTEGEN_SLOT_IDS } from '@/lib/nimi/slots'
import { cn } from '@/lib/utils'

type ViewMode = 'edit' | 'split' | 'preview'

const COPY = {
  en: {
    defaultFileName: DEFAULT_GUEST_FILENAME.en,
    fileNameLabel: 'Note filename',
    edit: 'Edit',
    split: 'Split',
    preview: 'Preview',
    newNote: 'New',
    openLocal: 'Import .md',
    copy: 'Copy',
    copied: 'Copied',
    download: 'Download .md',
    openPcWorkspace: 'PC Workspace',
    aiAssist: 'AI Assist',
    placeholder: 'Start writing in Markdown...',
    emptyPreview: 'Nothing to preview yet.',
    localNotice: 'This browser keeps your guest draft when you close the tab, sign in or sign out. Others using this browser may see it. Download a copy if needed, then choose New to clear it.',
    saveFailed: 'This browser could not save the change. Others may still see a previous draft. Download any work you want to keep.',
    words: (count: number) => `${count} words`,
    characters: (count: number) => `${count} chars`,
    pcWorkspaceFeature: 'PC Markdown workspace',
    aiAssistFeature: 'AI writing assistant',
  },
  zh: {
    defaultFileName: DEFAULT_GUEST_FILENAME.zh,
    fileNameLabel: '笔记文件名',
    edit: '编辑',
    split: '分栏',
    preview: '预览',
    newNote: '新建',
    openLocal: '导入 .md',
    copy: '复制',
    copied: '已复制',
    download: '下载 .md',
    openPcWorkspace: '电脑工作区',
    aiAssist: 'AI 写作',
    placeholder: '开始用 Markdown 记录想法...',
    emptyPreview: '暂无可预览的内容。',
    localNotice: '访客草稿保存在此浏览器中，关闭页面、登录或退出后，其他使用者仍可能看到。需要留存请先下载，再点「新建」清空。',
    saveFailed: '浏览器保存失败，其他使用者仍可能看到旧草稿。请下载需要保留的内容。',
    words: (count: number) => `${count} 词`,
    characters: (count: number) => `${count} 字`,
    pcWorkspaceFeature: '电脑 Markdown 工作区',
    aiAssistFeature: 'AI 写作助手',
  },
} as const

function readGuestStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

export { normalizeGuestMarkdownFilename }

export function WebGuestMarkdownWorkspace({ language }: { language: 'zh' | 'en' }) {
  const copy = COPY[language]
  const [draft, setDraft] = useState<GuestMarkdownDraft>(() => (
    loadGuestMarkdownDraft(readGuestStorage(), language)
  ))
  const [viewMode, setViewMode] = useState<ViewMode>('split')
  const [saveFailed, setSaveFailed] = useState(false)
  const [copied, setCopied] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const updateDraft = useCallback((next: GuestMarkdownDraft) => {
    setDraft(next)
    setSaveFailed(!saveGuestMarkdownDraft(readGuestStorage(), next))
  }, [])

  useEffect(() => {
    setDraft(current => (
      current.hasEdited
        ? current
        : {
            fileName: COPY[language].defaultFileName,
            content: DEFAULT_GUEST_MARKDOWN_CONTENT[language],
            hasEdited: false,
          }
    ))
  }, [language])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  const { fileName, content } = draft

  const handleDownload = useCallback(() => {
    const payload = createGuestMarkdownDownloadPayload(fileName, content, copy.defaultFileName)
    const blob = new Blob([payload.content], { type: payload.mimeType })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = payload.fileName
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  }, [content, copy.defaultFileName, fileName])

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(content)
      setCopied(true)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  }, [content])

  const handleNewNote = useCallback(() => {
    updateDraft({
      fileName: copy.defaultFileName,
      content: '',
      hasEdited: true,
    })
  }, [copy.defaultFileName, updateDraft])

  const handleFileImport = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    void file.text().then(text => {
      updateDraft({
        fileName: normalizeGuestMarkdownFilename(file.name, copy.defaultFileName),
        content: text,
        hasEdited: true,
      })
    }).catch(() => undefined)
  }, [copy.defaultFileName, updateDraft])

  const handleOpenPcWorkspace = useCallback(async () => {
    const result = await requireNimiRuntime({
      feature: copy.pcWorkspaceFeature,
      action: 'storage',
    })
    if (isNimiConnectionRequiredResult(result)) return
  }, [copy.pcWorkspaceFeature])

  const handleAiAssist = useCallback(async () => {
    const result = await requireNimiRuntime({
      feature: copy.aiAssistFeature,
      action: 'ai',
      slotId: NOTEGEN_SLOT_IDS.main,
    })
    if (isNimiConnectionRequiredResult(result)) return
  }, [copy.aiAssistFeature])

  const handleEditorKeyDown = useCallback((event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault()
      handleDownload()
      return
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      const target = event.currentTarget
      const start = target.selectionStart
      const end = target.selectionEnd
      const next = `${content.slice(0, start)}  ${content.slice(end)}`
      updateDraft({ fileName, content: next, hasEdited: true })
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 2
      })
    }
  }, [content, fileName, handleDownload, updateDraft])

  const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background text-foreground">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <img
            src={getNimiShell()?.bootstrap.iconUrl || '/app-icon.png'}
            alt="NoteGen"
            width={24}
            height={24}
            className="size-6 shrink-0 rounded-md dark:invert"
          />
          <span className="shrink-0 text-sm font-semibold tracking-tight">NoteGen</span>
          <span className="text-muted-foreground/50" aria-hidden="true">/</span>
          <input
            type="text"
            aria-label={copy.fileNameLabel}
            value={fileName}
            onChange={event => {
              updateDraft({ fileName: event.target.value, content, hasEdited: true })
            }}
            className="h-7 min-w-28 max-w-52 rounded-md border border-transparent bg-transparent px-2 text-sm font-medium text-foreground transition-colors hover:border-border focus:border-ring focus:bg-muted/30 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center rounded-md border border-border bg-muted/40 p-0.5" role="group">
            <Button
              type="button"
              variant={viewMode === 'edit' ? 'secondary' : 'ghost'}
              size="xs"
              onClick={() => setViewMode('edit')}
              className="gap-1"
            >
              <PenLine className="size-3.5" />
              <span>{copy.edit}</span>
            </Button>
            <Button
              type="button"
              variant={viewMode === 'split' ? 'secondary' : 'ghost'}
              size="xs"
              onClick={() => setViewMode('split')}
              className="gap-1"
            >
              <Columns2 className="size-3.5" />
              <span>{copy.split}</span>
            </Button>
            <Button
              type="button"
              variant={viewMode === 'preview' ? 'secondary' : 'ghost'}
              size="xs"
              onClick={() => setViewMode('preview')}
              className="gap-1"
            >
              <Eye className="size-3.5" />
              <span>{copy.preview}</span>
            </Button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,text/markdown,text/plain"
            onChange={handleFileImport}
            className="hidden"
          />
          <Button type="button" variant="ghost" size="xs" onClick={handleNewNote} className="gap-1">
            <FilePlus2 className="size-3.5" />
            <span>{copy.newNote}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => fileInputRef.current?.click()}
            className="gap-1"
          >
            <Upload className="size-3.5" />
            <span className="hidden sm:inline">{copy.openLocal}</span>
          </Button>
          <Button type="button" variant="ghost" size="xs" onClick={() => void handleCopy()} className="gap-1">
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            <span className="hidden sm:inline">{copied ? copy.copied : copy.copy}</span>
          </Button>
          <Button type="button" variant="outline" size="xs" onClick={handleDownload} className="gap-1">
            <Download className="size-3.5" />
            <span>{copy.download}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => void handleOpenPcWorkspace()}
            className="gap-1"
          >
            <FolderOpen className="size-3.5" />
            <span className="hidden md:inline">{copy.openPcWorkspace}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => void handleAiAssist()}
            className="gap-1"
          >
            <Sparkles className="size-3.5" />
            <span className="hidden md:inline">{copy.aiAssist}</span>
          </Button>
        </div>
      </header>

      <main className="flex min-h-0 flex-1 overflow-hidden">
        {viewMode !== 'preview' && (
          <section
            aria-label={copy.edit}
            className={cn(
              'flex min-h-0 flex-1 flex-col',
              viewMode === 'split' && 'border-r border-border',
            )}
          >
            <textarea
              value={content}
              onChange={event => {
                updateDraft({ fileName, content: event.target.value, hasEdited: true })
              }}
              onKeyDown={handleEditorKeyDown}
              placeholder={copy.placeholder}
              spellCheck={false}
              className="h-full w-full flex-1 resize-none bg-background p-5 font-mono text-sm leading-7 text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </section>
        )}

        {viewMode !== 'edit' && (
          <section
            aria-label={copy.preview}
            className="min-h-0 flex-1 overflow-y-auto bg-muted/15 px-6 py-5"
          >
            <div className="mx-auto max-w-3xl">
              {content.trim() ? (
                <StreamdownRenderer markdown={content} interactiveCodeBlocks />
              ) : (
                <p className="text-sm text-muted-foreground">{copy.emptyPreview}</p>
              )}
            </div>
          </section>
        )}
      </main>

      <footer className="flex min-h-7 shrink-0 flex-wrap items-center justify-between gap-x-3 border-t border-border bg-background px-3 py-1.5 text-xs text-muted-foreground">
        {saveFailed
          ? <span role="alert" className="text-destructive">{copy.saveFailed}</span>
          : <span>{copy.localNotice}</span>}
        <span className="shrink-0 tabular-nums">
          {copy.words(wordCount)} · {copy.characters(content.length)}
        </span>
      </footer>
    </div>
  )
}
