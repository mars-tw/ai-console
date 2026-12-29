import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import ErrorBoundary from './components/ErrorBoundary'
import { initTheme } from './theme'
const App = lazy(() => import('./App'))
const MobileApp = lazy(() => import('./mobile/MobileApp'))

// 在 React 掛載之前就套用，不然會先閃一下另一個主題
initTheme()

// /m 是手機遙控頁：同一份前端，靠路徑分流。它跑在遙控埠上，每個 /api 請求都要帶配對 token
//（MobileApp 自己把 fetch 包起來）。不走 App：桌面主控台含對話，遙控不開。
const isMobileRemote = location.pathname === '/m' || location.pathname.startsWith('/m/')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <Suspense fallback={<div role="status" className="p-6 text-sm text-mute2">AI Console…</div>}>
        {isMobileRemote ? <MobileApp /> : <App />}
      </Suspense>
    </ErrorBoundary>
  </StrictMode>,
)
