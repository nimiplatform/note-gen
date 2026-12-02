import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import type { AddressInfo } from 'node:net'

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.webp': 'image/webp', '.wasm': 'application/wasm',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf',
}

export async function serveNoteGenExport(directory: string) {
  const server = createServer(async (request, response) => {
    const fail = (status: number) => { response.writeHead(status).end() }
    if (!['GET', 'HEAD'].includes(request.method ?? '')) return fail(405)
    if (request.headers.host !== '127.0.0.1:' + (server.address() as AddressInfo).port) return fail(403)
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)
      if (/[\\:\x00]/.test(pathname) || pathname.split('/').includes('..')) return fail(400)
      const file = path.resolve(directory, '.' + pathname)
      const relative = path.relative(directory, file)
      if (relative.startsWith('..') || path.isAbsolute(relative)) return fail(403)
      const candidates = pathname.endsWith('/') ? [path.join(file, 'index.html')] : [file, file + '.html']
      for (const candidate of candidates) {
        const info = await stat(candidate).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
          throw error
        })
        if (!info?.isFile()) continue
        response.writeHead(200, { 'Content-Type': mime[path.extname(candidate)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' })
        if (request.method === 'HEAD') response.end()
        else createReadStream(candidate).on('error', error => response.destroy(error)).pipe(response)
        return
      }
      fail(404)
    } catch { if (!response.headersSent) fail(400) }
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return { url: 'http://127.0.0.1:' + (server.address() as AddressInfo).port, close: () => server.close() }
}
