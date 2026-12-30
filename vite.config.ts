import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const enableMobileHttps = mode === 'mobile';
  const env = loadEnv(mode, '.', 'VITE_');
  const basePath = env.VITE_BASE_PATH || '/';

  return {
    base: basePath,
    // Il motore AI vive in un worker che carica a richiesta una delle tre versioni di onnxruntime.
    worker: { format: 'es' as const },
    plugins: [
      react(),
      tailwindcss(),
      ...(enableMobileHttps ? [basicSsl()] : []),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icons/icon.svg', 'icons/apple-touch-icon.png'],
        manifest: {
          name: 'ScattoCoach — Assistente Fotografico AI',
          short_name: 'ScattoCoach',
          description:
            'Un voto alla bellezza della foto mentre inquadri, tecniche di luce e profondità per rifarla meglio, correzioni con anteprima.',
          theme_color: '#000000',
          background_color: '#000000',
          display: 'standalone',
          orientation: 'portrait',
          lang: 'it',
          start_url: basePath,
          scope: basePath,
          icons: [
            {
              src: 'icons/icon-192.png',
              sizes: '192x192',
              type: 'image/png',
            },
            {
              src: 'icons/icon-512.png',
              sizes: '512x512',
              type: 'image/png',
            },
            {
              src: 'icons/icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // Modelli (.onnx, .bin) e motore (.wasm) restano fuori: li scarica l'app, con avviso e
          // avanzamento, e li conserva in una cache sua (vedi src/ai/modelStore.ts).
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          navigateFallback: `${basePath}index.html`,
        },
      }),
    ],
    server: {
      port: 5173,
      strictPort: false,
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: './src/test/setup.ts',
    },
  };
});
