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

installEnterNavigation(document);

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
