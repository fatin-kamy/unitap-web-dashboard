
import { defineConfig } from 'vite'
import { resolve, dirname } from 'node:path'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const pagesDir = resolve(__dirname, 'src/pages')

const htmlPages = Object.fromEntries(
  readdirSync(pagesDir)
    .filter((file) => file.endsWith('.html'))
    .map((file) => [
      file.replace('.html', ''),
      resolve(pagesDir, file),
    ])
)

export default defineConfig({
  base: '/',
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        ...htmlPages,
      },
    },
  },
})
