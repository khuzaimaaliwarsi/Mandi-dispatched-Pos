import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@flaticon/flaticon-uicons/css/regular/rounded.css';
import '@/styles/index.css';
import App from '@/app/App';
import { installEnterNavigation } from '@/lib/enterNavigation.mjs';
import { reloadOnceForNewBuild } from '@/components/shared/ErrorBoundary';

installEnterNavigation(document);

window.addEventListener('vite:preloadError', (event) => {
  if (reloadOnceForNewBuild()) {
    event.preventDefault();
  }
});

// Keep the one-time reload marker briefly to prevent offline reload loops, then clean the URL.
try {
  const url = new URL(window.location.href);
  if (url.searchParams.has('_r')) {
    setTimeout(() => {
      try {
        const current = new URL(window.location.href);
        if (current.searchParams.has('_r')) {
          current.searchParams.delete('_r');
          window.history.replaceState({}, '', current.pathname + current.search + current.hash);
        }
      } catch {
        // Ignore URL manipulation errors
      }
    }, 10000);
  }
} catch {
  // Ignore URL manipulation errors
}

try {
  window.localStorage.removeItem('mandi_dispatch_erp_ws_v1');
} catch {
  // Ignore storage access errors
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
