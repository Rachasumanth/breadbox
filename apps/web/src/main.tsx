import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './ui/ErrorBoundary';
import './styles.css';

// A rebuild can replace hashed lazy chunks while an older page is still open.
// Load the new entrypoint once; keep the error boundary if the problem persists.
const CHUNK_RELOAD_KEY = 'breadbox:chunk-reload-at';
const CHUNK_RELOAD_COOLDOWN_MS = 10_000;

window.addEventListener('vite:preloadError', () => {
  const now = Date.now();
  try {
    const lastReload = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? 0);
    if (now - lastReload < CHUNK_RELOAD_COOLDOWN_MS) return;
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
  } catch {
    // Without session storage there is no reload-loop guard; leave the error boundary visible.
    return;
  }
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary label="Breadbox" fullScreen>
    <App />
  </ErrorBoundary>,
);
