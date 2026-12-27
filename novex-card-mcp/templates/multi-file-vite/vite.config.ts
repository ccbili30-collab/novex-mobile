import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  build: {
    outDir: 'stage',
    emptyOutDir: true,
    sourcemap: false,
  },
})
