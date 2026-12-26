import { build } from 'vite'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
await build({ root, configFile: false, publicDir: false,
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  build: { ssr: 'proxy/src/server.mjs', outDir: 'dist/metadata', target: 'node24',
    rollupOptions: { output: { entryFileNames: 'relay.mjs' } } }
})
