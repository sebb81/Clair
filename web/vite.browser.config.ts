import {fileURLToPath} from 'node:url'
import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'

const directory = (value: string) => fileURLToPath(new URL(value, import.meta.url))
export default defineConfig({
  root:directory('./browser/'),
  publicDir:false,
  plugins:[react()],
  build:{outDir:directory('../data/clair-browser/'), assetsInlineLimit:0, emptyOutDir:false},
})
