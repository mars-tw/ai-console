import Home from './pages/Home'

/**
 * The app no longer watches legacy dispatch records in the background. Reading a status page must
 * never start, continue, retry, queue, or auto-hand off coding work.
 */
export default function App() {
  // Desktop and /m are split before mounting. There are no nested desktop
  // routes; the view query is interpreted by Home's explicit allowlist.
  return location.pathname === '/' ? <Home /> : <a href="/">AI Console</a>
}
