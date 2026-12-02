import { spawn } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createRequire } from 'node:module'
import path from 'node:path'
import { defineConfig, loadEnv, mergeConfig, type Plugin } from 'vite'
import { nimiWebViteConfig } from '@nimiplatform/app-tools/web'

const root = import.meta.dirname
const require = createRequire(import.meta.url)

function noteGenPages(config: string, assetPath: string, serve: boolean): Plugin {
  let exported: string | undefined
  let staging: string | undefined
  return {
    name: 'notegen-next-pages',
    async buildStart() {
      if (serve) return
      const local = path.join(root, '.nimi/local')
      await mkdir(local, { recursive: true })
      staging = await mkdtemp(path.join(local, 'next-export-'))
      for (const entry of ['src', 'messages', 'config', 'public', 'package.json', 'tsconfig.json', 'next.config.ts', 'postcss.config.mjs', 'components.json', '.eslintrc.json']) {
        await cp(path.join(root, entry), path.join(staging, entry), { recursive: true })
      }
      const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'build', '--turbopack'], {
        cwd: staging, stdio: 'inherit', windowsHide: true,
        env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', NEXT_PUBLIC_NOTEGEN_WEB_CONFIG: config,
          NEXT_PUBLIC_NOTEGEN_ASSET_PREFIX: '/' + assetPath, NOTEGEN_PACKAGE_ROOT: root },
      })
      await new Promise<void>((resolve, reject) => {
        child.once('error', reject)
        child.once('exit', code => code === 0 ? resolve() : reject(new Error('NoteGen Web export failed with exit ' + code)))
      })
      exported = path.join(staging, 'out')
    },
    async generateBundle() {
      if (!exported) return
      const files = await readdir(exported, { recursive: true, withFileTypes: true })
      for (const item of files) {
        if (!item.isFile()) continue
        const file = path.join(item.parentPath, item.name)
        const name = path.relative(exported, file).split(path.sep).join('/')
        if (name.endsWith('.map') || name === 'plugin-runtime.js' || name === 'markdown-lexer.js') continue
        const fileName = name.startsWith('_next/') ? assetPath + '/' + name : name
        this.emitFile({ type: 'asset', fileName, source: await readFile(file) })
      }
    },
    async closeBundle() {
      if (staging) await rm(staging, { recursive: true, force: true })
    },
  }
}

export default defineConfig(async ({ command, mode }) => {
  const serve = command === 'serve'
  const env = { ...loadEnv(mode, root, ''), ...process.env }
  const web = nimiWebViteConfig({ root, env, serve, release: mode === 'web-release', credentialMode: 'same-origin-cookie' })
  const assets = web.build?.assetsDir ?? 'assets'
  let developmentServer
  if (serve) {
    process.env.NEXT_PUBLIC_NOTEGEN_WEB_CONFIG = web.define.__NIMI_APP_WEB_CONFIG__
    process.env.NOTEGEN_NEXT_DEV_DIR = '.nimi/local/web-next-dev'
    const { default: next } = await import('next')
    const app = next({ dev: true, turbo: true, dir: root, hostname: '127.0.0.1' })
    await app.prepare()
    const http = createServer(app.getRequestHandler())
    http.on('upgrade', app.getUpgradeHandler())
    await new Promise<void>((resolve, reject) => { http.once('error', reject); http.listen(0, '127.0.0.1', resolve) })
    developmentServer = {
      origin: 'http://127.0.0.1:' + (http.address() as AddressInfo).port,
      close: () => { http.closeAllConnections(); http.close(); void app.close() },
    }
  }
  return mergeConfig(web, {
    publicDir: false, appType: 'custom', resolve: { alias: { '@': path.join(root, 'src') } },
    server: { watch: { ignored: ['**/.next/**', '**/.nimi/local/**', '**/out/**', '**/dist*/**'] },
      ...(developmentServer ? { proxy: { '/': { target: developmentServer.origin, ws: true } } } : {}) },
    plugins: [
      ...(developmentServer ? [{ name: 'notegen-dev-server', configureServer(server) { server.httpServer?.once('close', developmentServer.close) } } satisfies Plugin] : []),
      noteGenPages(web.define.__NIMI_APP_WEB_CONFIG__, assets, serve),
    ],
    build: { outDir: 'dist-web', rollupOptions: {
      input: { 'plugin-runtime': path.join(root, 'src/lib/plugins/runtime/plugin-runtime.worker.ts'),
        'markdown-lexer': path.join(root, 'src/app/core/main/editor/markdown/markdown-lexer-worker.ts') },
      output: { entryFileNames: assets + '/[name].js' },
    } },
  })
})
