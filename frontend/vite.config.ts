import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { join } from 'node:path'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    // The API runs next to it, on the port from the settings of the server, so the browser sees one address, as in production.
    proxy: { '/api': `http://localhost:${loadEnv(mode, join(import.meta.dirname, '..'), 'PORT').PORT || 5000}` },
  },
}))
