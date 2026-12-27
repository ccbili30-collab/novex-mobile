import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: './',
  plugins: [react()],
  server: { host: '127.0.0.1', strictPort: true, fs: { allow: ['.', '../novex-card-mcp/src'] } },
  build: {
    outDir: 'dist',
    sourcemap: false,
    manifest: true,
    rollupOptions: {
      input: ['index.html', 'lab.html'],
      output: {
        manualChunks: {
          markdown: ['mdast-util-from-markdown', 'mdast-util-gfm', 'micromark-extension-gfm', 'micromark-util-sanitize-uri'],
        },
      },
    },
  },
})
