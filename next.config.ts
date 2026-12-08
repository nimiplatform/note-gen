import createNextIntlPlugin from 'next-intl/plugin';
import type { NextConfig } from "next";


const withNextIntl = createNextIntlPlugin();

const nextConfig: NextConfig = {
  /* config options here */
  output: "export",
  images: {
    unoptimized: true,
  },
  assetPrefix: process.env.NEXT_PUBLIC_NOTEGEN_ASSET_PREFIX || undefined,
  ...(process.env.NODE_ENV === 'development' ? { distDir: process.env.NOTEGEN_NEXT_DEV_DIR ?? '.nimi/local/desktop-next-dev' } : {}),
  sassOptions: {
    silenceDeprecations: ['legacy-js-api'],
  },
  reactStrictMode: false,
  turbopack: {
    ...(process.env.NEXT_PUBLIC_NOTEGEN_WEB_CONFIG
      ? {
          resolveAlias: {
            '@/components/nimi-desktop-session.desktop': './src/components/nimi-desktop-session.web.ts',
          },
        }
      : {}),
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
