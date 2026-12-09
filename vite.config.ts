import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  root: path.join(rootDir, 'client'),
  plugins: [react()],
  build: {
    outDir: path.join(rootDir, 'public'),
    emptyOutDir: false,
    assetsDir: 'assets',
    manifest: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/app.[hash].js',
        chunkFileNames: 'assets/chunk-[name].[hash].js',
        assetFileNames: 'assets/[name].[hash][extname]',
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/openapi.json': 'http://127.0.0.1:8787',
      '/api-docs-spec.json': 'http://127.0.0.1:8787',
    },
  },
})
