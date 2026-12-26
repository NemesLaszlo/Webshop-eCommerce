// First: the schemas ask for this setting when they are made.
import './lib/zodSettings.ts'
import { focusManager, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { onReturn } from './api/onReturn.ts'
import { queryClient } from './api/queries.ts'
import './index.css'
import { router } from './routes.tsx'

// By itself, TanStack Query notices only another tab, and not another window next to this one.
focusManager.setEventListener((setFocused) => onReturn(() => setFocused()))

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root')

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
