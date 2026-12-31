import React from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import { TooltipProvider } from './components/ui'
import { Toaster } from './components/toast'
import { bootstrapAppearance } from './lib/appearance'
import { installOverlayInteractionGuard } from './lib/overlayGuard'
import { installEscapeManager } from './lib/escapeManager'
import './index.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
      staleTime: 30000,
    },
  },
})

bootstrapAppearance()
installOverlayInteractionGuard()
installEscapeManager()

createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={300}>
        <App />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  </React.StrictMode>,
)
