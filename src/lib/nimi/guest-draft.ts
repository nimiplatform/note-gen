export type GuestLanguage = 'en' | 'zh'

export interface GuestMarkdownDraft {
  readonly fileName: string
  readonly content: string
  readonly hasEdited: boolean
}

export interface GuestMarkdownStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export const GUEST_MARKDOWN_DRAFT_STORAGE_KEY = 'notegen:web-guest-markdown-draft:v1'

export const DEFAULT_GUEST_MARKDOWN_CONTENT: Record<GuestLanguage, string> = {
  en: `# Field Notes

Write Markdown here, preview it live, or download the \`.md\` file to your device.

- [x] Instant local Markdown editing and preview
- [x] Import and download \`.md\` files locally
- [ ] Open your PC workspace or use AI writing tools anytime

\`\`\`markdown
> Tip: Use **Split** or **Preview** in the toolbar above to check formatting.
\`\`\`
`,
  zh: `# 随手笔记

在这里直接编写 Markdown、实时预览，或将 \`.md\` 文件下载到本地设备。

- [x] 无需登录即可本地编辑与实时预览
- [x] 支持导入与导出本地 \`.md\` 文件
- [ ] 需要时可随时打开主电脑工作区或使用 AI 写作助手

\`\`\`markdown
> 提示：可在顶部工具栏切换「编辑 / 分栏 / 预览」视图。
\`\`\`
`,
}

export const DEFAULT_GUEST_FILENAME: Record<GuestLanguage, string> = {
  en: 'untitled.md',
  zh: '未命名笔记.md',
}

export function normalizeGuestMarkdownFilename(rawName: string, fallback = 'untitled.md'): string {
  const cleaned = rawName
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
  const base = cleaned || fallback
  return /\.(?:md|markdown)$/i.test(base) ? base : `${base}.md`
}

export function createDefaultGuestMarkdownDraft(language: GuestLanguage): GuestMarkdownDraft {
  return {
    fileName: DEFAULT_GUEST_FILENAME[language],
    content: DEFAULT_GUEST_MARKDOWN_CONTENT[language],
    hasEdited: false,
  }
}

export function loadGuestMarkdownDraft(
  storage: GuestMarkdownStorage | null | undefined,
  language: GuestLanguage,
): GuestMarkdownDraft {
  const fallback = createDefaultGuestMarkdownDraft(language)
  if (!storage) return fallback
  try {
    const raw = storage.getItem(GUEST_MARKDOWN_DRAFT_STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<GuestMarkdownDraft> | null
    if (!parsed || typeof parsed !== 'object') return fallback
    if (typeof parsed.content !== 'string' || typeof parsed.fileName !== 'string') {
      return fallback
    }
    return {
      fileName: parsed.fileName || fallback.fileName,
      content: parsed.content,
      hasEdited: parsed.hasEdited === true,
    }
  } catch {
    return fallback
  }
}

export function saveGuestMarkdownDraft(
  storage: GuestMarkdownStorage | null | undefined,
  draft: GuestMarkdownDraft,
): void {
  if (!storage || !draft.hasEdited) return
  try {
    storage.setItem(GUEST_MARKDOWN_DRAFT_STORAGE_KEY, JSON.stringify({
      fileName: draft.fileName,
      content: draft.content,
      hasEdited: true,
    }))
  } catch {
    // Storage may be unavailable or full in restricted browsing modes.
  }
}

export function createGuestMarkdownDownloadPayload(
  fileName: string,
  content: string,
  fallback = 'untitled.md',
): { readonly fileName: string; readonly mimeType: string; readonly content: string } {
  return {
    fileName: normalizeGuestMarkdownFilename(fileName, fallback),
    mimeType: 'text/markdown;charset=utf-8',
    content,
  }
}
