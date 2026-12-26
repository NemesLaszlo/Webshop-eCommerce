// First: the schemas ask for this setting when they are made.
import './lib/zodSettings.ts'
import headingFont from '@fontsource-variable/familjen-grotesk/files/familjen-grotesk-latin-wght-normal.woff2?url'
import { focusManager, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { preload } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { onReturn } from './api/onReturn.ts'
import { queryClient } from './api/queries.ts'
import './index.css'
import { router } from './routes.tsx'

// By itself, TanStack Query notices only another tab, and not another window next to this one.
focusManager.setEventListener((setFocused) => onReturn(() => setFocused()))

// While the settings of the shop are on their way. Otherwise the first headings would change their font in front of the reader.
preload(headingFont, { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' })

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root')

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
