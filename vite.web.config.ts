import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { createServer, request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createRequire } from 'node:module'
import path from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { nimiAppVitePlugin } from '@nimiplatform/app-tools/vite'

const root = import.meta.dirname
const require = createRequire(import.meta.url)

function transformHtmlWithPlugin(plugin: Plugin, html: string): Promise<string> | string {
  const hook = plugin.transformIndexHtml
  if (!hook) return html
  if (typeof hook === 'function') {
    const out = hook.call({} as never, html, { path: '/', filename: 'index.html' } as never)
    return typeof out === 'string' ? out : Promise.resolve(out).then(res => (typeof res === 'string' ? res : html))
  }
  if (typeof hook === 'object' && typeof hook.handler === 'function') {
    const out = hook.handler.call({} as never, html, { path: '/', filename: 'index.html' } as never)
    return typeof out === 'string' ? out : Promise.resolve(out).then(res => (typeof res === 'string' ? res : html))
  }
  return html
}

const EXECUTABLE_SCRIPT_TYPES = new Set([
  '',
  'module',
  'text/javascript',
  'application/javascript',
  'text/ecmascript',
  'application/ecmascript',
])

const SCRIPT_TAG_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
const SCRIPT_SRC_RE = /\bsrc\s*=/i
const SCRIPT_TYPE_RE = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i

function isExecutableInlineScript(attributes: string, body: string): boolean {
  if (!body.trim()) return false
  if (SCRIPT_SRC_RE.test(attributes)) return false
  const typeMatch = SCRIPT_TYPE_RE.exec(attributes)
  if (!typeMatch) return true
  const rawType = (typeMatch[1] ?? typeMatch[2] ?? typeMatch[3] ?? '').split(';', 1)[0].trim().toLowerCase()
  return EXECUTABLE_SCRIPT_TYPES.has(rawType)
}

export function externalizeInlineScripts(
  html: string,
  assetsDir: string,
  sourcePath = 'index.html',
): { html: string; inlineScripts: Array<{ fileName: string; source: string }> } {
  const cleanAssetsDir = assetsDir.replace(/^\/+|\/+$/g, '') || 'assets'
  const inlineScripts: Array<{ fileName: string; source: string }> = []
  const rewritten = html.replace(SCRIPT_TAG_RE, (tag, attributes: string, body: string) => {
    if (!isExecutableInlineScript(attributes, body)) return tag
    const hash = createHash('sha256').update(body).digest('hex')
    const fileName = `${cleanAssetsDir}/inline/${hash}.js`
    inlineScripts.push({ fileName, source: body })
    return `<script${attributes} src="/${fileName}"></script>`
  })
  for (const match of rewritten.matchAll(SCRIPT_TAG_RE)) {
    const attributes = match[1] ?? ''
    const body = match[2] ?? ''
    if (isExecutableInlineScript(attributes, body)) {
      throw new Error(`Hosted Web CSP violation: inline executable <script> remained in ${sourcePath}`)
    }
  }
  return { html: rewritten, inlineScripts }
}

function noteGenWebPlugin(nimiPlugin: Plugin, serve: boolean): Plugin {
  let assetsDir = 'assets'
  let webConfig = '1'
  let exported: string | undefined
  let staging: string | undefined

  return {
    name: 'notegen-next-web',
    config(userConfig) {
      assetsDir = userConfig.build?.assetsDir ?? 'assets'
      const defined = userConfig.define?.__NIMI_APP_WEB_CONFIG__
      webConfig = typeof defined === 'string' ? defined : '1'
      return {
        build: {
          outDir: 'dist-web',
          rollupOptions: {
            input: {
              'plugin-runtime': path.join(root, 'src/lib/plugins/runtime/plugin-runtime.worker.ts'),
              'markdown-lexer': path.join(root, 'src/app/core/main/editor/markdown/markdown-lexer-worker.ts'),
            },
            output: { entryFileNames: `${assetsDir}/[name].js` },
          },
        },
      }
    },
    configResolved(resolved) {
      assetsDir = resolved.build.assetsDir || assetsDir
    },
    async configureServer(server) {
      if (!serve) return
      process.env.NEXT_PUBLIC_NOTEGEN_WEB_CONFIG = webConfig
      process.env.NOTEGEN_NEXT_DEV_DIR = '.nimi/local/web-next-dev'
      const { default: next } = await import('next')
      const app = next({ dev: true, turbo: true, dir: root, hostname: '127.0.0.1' })
      await app.prepare()
      const nextHttp = createServer(app.getRequestHandler())
      nextHttp.on('upgrade', app.getUpgradeHandler())
      await new Promise<void>((resolve, reject) => {
        nextHttp.once('error', reject)
        nextHttp.listen(0, '127.0.0.1', resolve)
      })
      const nextPort = (nextHttp.address() as AddressInfo).port
      server.httpServer?.once('close', () => {
        nextHttp.closeAllConnections()
        nextHttp.close()
        void app.close()
      })
      server.httpServer?.on('upgrade', (req, socket, head) => {
        const pathname = (req.url || '/').split('?')[0]
        if (pathname.startsWith('/__nimi/')) return
        app.getUpgradeHandler()(req, socket, head)
      })
      server.middlewares.use((req, res, nextMiddleware) => {
        const rawUrl = req.url || '/'
        const pathname = rawUrl.split('?')[0]
        if (pathname === '/__nimi' || pathname.startsWith('/__nimi/') || pathname === '/api' || pathname.startsWith('/api/')) {
          nextMiddleware()
          return
        }
        const headers = { ...req.headers, host: `127.0.0.1:${nextPort}` }
        delete headers['accept-encoding']
        const upstream = httpRequest(
          { hostname: '127.0.0.1', port: nextPort, path: rawUrl, method: req.method, headers },
          upstreamRes => {
            const contentType = String(upstreamRes.headers['content-type'] || '')
            if (contentType.includes('text/html')) {
              const chunks: Buffer[] = []
              upstreamRes.on('data', (chunk: Buffer) => chunks.push(chunk))
              upstreamRes.on('end', () => {
                const rawHtml = Buffer.concat(chunks).toString('utf8')
                void Promise.resolve(transformHtmlWithPlugin(nimiPlugin, rawHtml)).then(
                  html => {
                    const outBytes = Buffer.from(html, 'utf8')
                    const outHeaders = { ...upstreamRes.headers }
                    delete outHeaders['content-encoding']
                    delete outHeaders['transfer-encoding']
                    outHeaders['content-length'] = String(outBytes.byteLength)
                    res.writeHead(upstreamRes.statusCode ?? 200, outHeaders)
                    res.end(outBytes)
                  },
                  err => nextMiddleware(err),
                )
              })
              return
            }
            res.writeHead(upstreamRes.statusCode ?? 200, upstreamRes.headers)
            upstreamRes.pipe(res)
          },
        )
        upstream.on('error', err => nextMiddleware(err))
        req.pipe(upstream)
      })
    },
    async buildStart() {
      if (serve) return
      const local = path.join(root, '.nimi/local')
      await mkdir(local, { recursive: true })
      staging = await mkdtemp(path.join(local, 'next-export-'))
      for (const entry of [
        'src',
        'messages',
        'config',
        'public',
        'package.json',
        'nimi.app.yaml',
        'tsconfig.json',
        'next.config.ts',
        'postcss.config.mjs',
        'components.json',
        '.eslintrc.json',
      ]) {
        await cp(path.join(root, entry), path.join(staging, entry), { recursive: true })
      }
      const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'build', '--turbopack'], {
        cwd: staging,
        stdio: 'inherit',
        windowsHide: true,
        env: {
          ...process.env,
          NEXT_TELEMETRY_DISABLED: '1',
          NEXT_PUBLIC_NOTEGEN_WEB_CONFIG: webConfig,
          NEXT_PUBLIC_NOTEGEN_ASSET_PREFIX: `/${assetsDir}`,
          NOTEGEN_PACKAGE_ROOT: root,
        },
      })
      await new Promise<void>((resolve, reject) => {
        child.once('error', reject)
        child.once('exit', code => (code === 0 ? resolve() : reject(new Error(`NoteGen Web export failed with exit ${code}`))))
      })
      exported = path.join(staging, 'out')
    },
    async generateBundle() {
      if (!exported) return
      const files = await readdir(exported, { recursive: true, withFileTypes: true })
      const cleanAssetsDir = assetsDir.replace(/^\/+|\/+$/g, '') || 'assets'
      const emittedInlineScripts = new Set<string>()
      for (const item of files) {
        if (!item.isFile()) continue
        const file = path.join(item.parentPath, item.name)
        const name = path.relative(exported, file).split(path.sep).join('/')
        if (name.endsWith('.map') || name === 'plugin-runtime.js' || name === 'markdown-lexer.js') continue
        const fileName = name.startsWith('_next/') ? `${cleanAssetsDir}/${name}` : name
        const bytes = await readFile(file)
        if (name.endsWith('.html')) {
          const { html, inlineScripts } = externalizeInlineScripts(bytes.toString('utf8'), cleanAssetsDir, name)
          for (const script of inlineScripts) {
            if (!emittedInlineScripts.has(script.fileName)) {
              this.emitFile({ type: 'asset', fileName: script.fileName, source: script.source })
              emittedInlineScripts.add(script.fileName)
            }
          }
          this.emitFile({ type: 'asset', fileName, source: html })
          continue
        }
        this.emitFile({ type: 'asset', fileName, source: bytes })
      }
    },
    async closeBundle() {
      if (staging) await rm(staging, { recursive: true, force: true })
    },
  }
}

export default defineConfig(({ command, mode }) => {
  const serve = command === 'serve'
  const env = { ...loadEnv(mode, root, ''), ...process.env }
  const nimiPlugin = nimiAppVitePlugin({
    root,
    env,
    release: mode === 'web-release',
    credentialMode: 'same-origin-cookie',
  })
  return {
    publicDir: false,
    appType: 'custom',
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: {
      watch: { ignored: ['**/.next/**', '**/.nimi/local/**', '**/out/**', '**/dist*/**'] },
    },
    plugins: [nimiPlugin, noteGenWebPlugin(nimiPlugin, serve)],
  }
})
