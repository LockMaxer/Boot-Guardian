import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'dist/main',
      rollupOptions: {
        input: {
          index: 'src/main/index.ts'
        }
      }
    }
  },
  preload: {
    build: {
      outDir: 'dist/preload',
      rollupOptions: {
        input: {
          index: 'src/preload/index.ts'
        }
      }
    }
  },
  renderer: {
    root: 'src/renderer',
    // The strict renderer CSP blocks Vite's inline React Fast Refresh preamble.
    // Disable dev HMR so the normal renderer entry loads without weakening CSP.
    server: { hmr: false },
    build: {
      outDir: 'dist/renderer',
      // Every asset is emitted as its own file. Vite's default inlines anything
      // under 4 KB as a base64 data URI, which makes the icons invisible to a
      // `dist` listing (and silently bloats the JS bundle) — so the shipped PNG
      // set is kept inspectable and verifiable instead.
      assetsInlineLimit: 0
    },
    plugins: [react()]
  }
})

