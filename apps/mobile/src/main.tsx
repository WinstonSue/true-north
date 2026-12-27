/** Shared entry point for the mobile web client and native WebViews. */
import './runtime/webview-compat.ts'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@deepseek-ai/dsh-client-ui-theme/src/styles/base.css'
import '@deepseek-ai/dsh-client-ui-theme/src/styles/corner-shape.css'
import '@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css'
import '@deepseek-ai/dsh-client-ui-theme/src/styles/gradient-shadow-text.css'
import '@deepseek-ai/dsh-client-ui-theme/src/styles/focus.css'
import './styles/mobile-tokens.css'
import './styles/mobile-app.css'
import { MobileApp } from './App.tsx'

if (document.querySelector('meta[name="tn-mobile-web"]') && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('./mobile-sw.js', { scope: './' })
    .catch(error => console.warn('Mobile offline page unavailable', error))
}

const rootEl = document.getElementById('root')
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <MobileApp />
    </StrictMode>,
  )
}
