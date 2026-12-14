import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseAppManifestV2,
  projectShellBootstrapFromManifest,
} from '@nimiplatform/app-tools/vite';
import createNextIntlPlugin from 'next-intl/plugin';
import type { NextConfig } from "next";


const withNextIntl = createNextIntlPlugin();
const manifestPath = existsSync(path.join(process.cwd(), 'nimi.app.yaml'))
  ? path.join(process.cwd(), 'nimi.app.yaml')
  : path.join(path.dirname(fileURLToPath(import.meta.url)), 'nimi.app.yaml');
const desktopShellBootstrap = projectShellBootstrapFromManifest(
  parseAppManifestV2(readFileSync(manifestPath, 'utf8')),
  { carrier: 'native' },
);

const nextConfig: NextConfig = {
  /* config options here */
  output: "export",
  env: {
    NEXT_PUBLIC_NIMI_SHELL_BOOTSTRAP: JSON.stringify(desktopShellBootstrap),
  },
  images: {
    unoptimized: true,
  },
  assetPrefix: process.env.NEXT_PUBLIC_NOTEGEN_ASSET_PREFIX || undefined,
  ...(process.env.NODE_ENV === 'development' ? { distDir: process.env.NOTEGEN_NEXT_DEV_DIR ?? '.nimi/local/desktop-next-dev' } : {}),
  sassOptions: {
    silenceDeprecations: ['legacy-js-api'],
  },
  reactStrictMode: false,
  experimental: {
    cpus: 1,
    webpackMemoryOptimizations: true,
  },
  turbopack: {
    ...(process.env.NEXT_PUBLIC_NOTEGEN_WEB_CONFIG
      ? {
          resolveAlias: {
            '@/components/nimi-desktop-session.desktop': './src/components/nimi-desktop-session.web.ts',
          },
        }
      : {}),
  },
  webpack(config, { dev, isServer }) {
    if (dev && !isServer) {
      // Keep large startup bundles from being truncated during local Electron development.
      config.optimization.splitChunks = {
        chunks: (chunk: { name?: string }) => /^app\/(?:core\/)?(?:layout|main\/page)$/.test(chunk.name ?? ''),
        maxSize: 1024 * 1024,
        cacheGroups: { default: false, defaultVendors: false },
      };
    }
    return config;
  },
  devIndicators: false,
};

const configuredNext = withNextIntl(nextConfig);

// next-intl 3.x still injects its Turbopack alias through the deprecated
// experimental.turbo key. Normalize the plugin output for Next.js 15.3.
const legacyTurbo = configuredNext.experimental?.turbo;
if (legacyTurbo) {
  configuredNext.turbopack = { ...legacyTurbo, ...configuredNext.turbopack };
  if (configuredNext.experimental) delete configuredNext.experimental.turbo;
}

export default configuredNext;
