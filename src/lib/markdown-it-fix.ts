// Define isSpace globally to fix markdown-it issues with Next.js + Turbopack:
// https://github.com/markdown-it/markdown-it/issues/1082#issuecomment-2749656365
if (typeof window !== 'undefined') {
  const win = window as Window & { isSpace?: (code: number) => boolean }
  if (typeof win.isSpace === 'undefined') {
    win.isSpace = function isSpace(code: number): boolean {
      return code === 0x20 || code === 0x09 || code === 0x0A || code === 0x0B || code === 0x0C || code === 0x0D
    }
  }
}
