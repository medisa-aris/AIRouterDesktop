import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import electron from 'vite-plugin-electron/simple'
import renderer from 'vite-plugin-electron-renderer'
import { resolve } from 'path'
import { fileURLToPath } from 'url'

const __dirname = resolve(fileURLToPath(import.meta.url), '..')

export default defineConfig({
  plugins: [
    react(),

    electron({
      main: {
        entry: 'electron/main.ts',
        vite: {
          build: {
            outDir: 'dist-electron',
            minify: false,
            rollupOptions: {
              // Externalize electron, all node: built-ins, AND all npm packages.
              // npm packages (including @modelcontextprotocol/sdk) must NOT be bundled
              // into the ESM main process — they use CJS require() for native modules.
              external: [
                'electron',
                /^node:/,
                /^@modelcontextprotocol\//,
              ],
              output: {
                format: 'es',
                entryFileNames: '[name].js'
              }
            }
          }
        }
      },
      preload: {
        input: 'electron/preload.ts',
        vite: {
          build: {
            outDir: 'dist-electron',
            minify: false,
            rollupOptions: {
              external: ['electron'],
              output: {
                format: 'es',
                entryFileNames: '[name].js'
              }
            }
          }
        }
      }
    }),

    renderer(),
  ],

  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },

  server: {
    port: 5173,
  },
})