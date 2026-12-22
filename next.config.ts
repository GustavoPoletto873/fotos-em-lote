import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ['@sparticuz/chromium', 'playwright-core'],
  // O navegador vem compactado na pasta bin, que o rastreio automático não enxerga.
  outputFileTracingIncludes: { '/api/render': ['./node_modules/@sparticuz/chromium/bin/**', './node_modules/playwright-core/browsers.json', './node_modules/playwright-core/lib/**'] },
  turbopack: { root: import.meta.dirname },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
    ];
  },
};

export default config;
