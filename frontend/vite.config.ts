import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    // The API runs next to it, so the browser sees one address, as in production.
    proxy: { '/api': 'http://localhost:5000' },
  },
})
